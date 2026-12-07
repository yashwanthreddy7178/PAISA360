"""The owner's stored debts: create, list, rename, close and reopen them, and record rates.

A debt is never deleted. Closing it keeps its rates, payments and imported schedules, and
leaves it out of the default list so new schedules can't be imported into it.
"""

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Annotated, Literal, cast
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import and_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.errors import problem_responses
from paisa360_api.financial import PRIVATE
from paisa360_api.manual_accounts import Amount
from paisa360_api.modules.accounts.domain.entities import Currency
from paisa360_api.persistence.models import (
    Account,
    AuditLog,
    Debt,
    DebtRate,
    LedgerAccount,
    User,
)
from paisa360_api.transaction_management import Input

router = APIRouter(prefix="/debts")
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
# A decimal fraction, so 0.095 is 9.5% a year. The pattern keeps it within numeric(12,8).
AnnualRate = Annotated[str, Field(strict=True, pattern=r"^(?:0|[1-9][0-9]{0,3})(?:\.[0-9]{1,8})?$")]
TermMonths = Annotated[int, Field(strict=True, ge=1, le=600)]
AuditAction = Literal["create", "rename", "minimum_payment", "close", "reopen", "rate"]


# Amounts and rates are fixed-point decimal strings. Pydantic would write a stored zero,
# Decimal("0E-8"), in exponent form, which clients can't read as an amount.
class StoredDebtRate(BaseModel):
    effective_from: date
    annual_rate: str


class StoredDebt(BaseModel):
    id: UUID
    name: str
    currency: Currency
    original_principal: str
    minimum_payment: str
    term_months: int
    originated_on: date
    account_id: UUID | None
    closed_on: date | None
    annual_rate: str | None = Field(description="The rate in effect today, if any.")
    rates: list[StoredDebtRate]


class DebtCreate(Input):
    name: Name
    currency: Currency
    original_principal: Amount
    minimum_payment: Amount
    term_months: TermMonths
    originated_on: date
    annual_rate: AnnualRate = Field(description="The rate from the origination date.")
    account_id: UUID | None = Field(
        default=None, description="An open liability account in the debt's currency."
    )


class DebtUpdate(Input):
    name: Name | None = None
    minimum_payment: Amount | None = None
    closed: bool | None = None


class DebtRateChange(Input):
    effective_from: date
    annual_rate: AnnualRate


def today() -> date:
    return datetime.now(UTC).date()


def view(debt: Debt, rates: list[DebtRate], on: date) -> StoredDebt:
    ordered = sorted(rates, key=lambda rate: rate.effective_from)
    in_effect = [rate.annual_rate for rate in ordered if rate.effective_from <= on]
    return StoredDebt(
        id=debt.id,
        name=debt.name,
        currency=cast(Currency, debt.currency),
        original_principal=format(debt.original_principal, "f"),
        minimum_payment=format(debt.minimum_payment, "f"),
        term_months=debt.term_months,
        originated_on=debt.originated_on,
        account_id=debt.account_id,
        closed_on=debt.closed_on,
        annual_rate=format(in_effect[-1], "f") if in_effect else None,
        rates=[
            StoredDebtRate(
                effective_from=rate.effective_from, annual_rate=format(rate.annual_rate, "f")
            )
            for rate in ordered
        ],
    )


async def rates_for(
    session: AsyncSession, owner: UUID, debt_ids: list[UUID]
) -> dict[UUID, list[DebtRate]]:
    if not debt_ids:
        return {}
    rows = await session.scalars(
        select(DebtRate)
        .where(DebtRate.owner_id == owner, DebtRate.debt_id.in_(debt_ids))
        # Return stored values, not the ones a write in this request set in memory.
        .execution_options(populate_existing=True)
    )
    grouped: dict[UUID, list[DebtRate]] = {}
    for row in rows:
        grouped.setdefault(row.debt_id, []).append(row)
    return grouped


async def is_open_liability(
    session: AsyncSession, owner: UUID, account_id: UUID, currency: str
) -> bool:
    """Whether the owner has this open liability account in the debt's currency."""
    row = (
        await session.execute(
            select(Account, LedgerAccount.kind)
            .outerjoin(
                LedgerAccount,
                and_(
                    LedgerAccount.owner_id == Account.owner_id,
                    LedgerAccount.account_id == Account.id,
                ),
            )
            .where(Account.owner_id == owner, Account.id == account_id)
            .where(Account.closed_on.is_(None))
        )
    ).first()
    if row is None:
        return False
    account, ledger_kind = row
    # Manual accounts keep their kind on the ledger account, linked ones on the account.
    kind: str | None = ledger_kind if ledger_kind is not None else account.linked_kind
    return kind == "liability" and account.currency == currency


async def owned_debt(session: AsyncSession, owner: UUID, debt_id: UUID) -> Debt:
    debt = await session.scalar(
        select(Debt).where(Debt.owner_id == owner, Debt.id == debt_id).with_for_update()
    )
    if debt is None:
        raise HTTPException(status_code=404)
    return debt


def audit(session: AsyncSession, owner: UUID, debt_id: UUID, action: AuditAction) -> None:
    session.add(
        AuditLog(
            owner_id=owner, actor_id=owner, entity_id=debt_id, entity_type="debt", action=action
        )
    )


async def respond(session: AsyncSession, owner: UUID, debt: Debt, response: Response) -> StoredDebt:
    """The debt as stored, so a write returns the same values as the list."""
    await session.flush()
    await session.refresh(debt)
    rates = await rates_for(session, owner, [debt.id])
    response.headers.update(PRIVATE)
    return view(debt, rates.get(debt.id, []), today())


@router.get("", operation_id="listDebts", responses=problem_responses(401))
async def list_debts(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    response: Response,
    include_closed: bool = False,
) -> list[StoredDebt]:
    """List the owner's debts by name. Closed debts are left out unless requested."""
    query = select(Debt).where(Debt.owner_id == owner)
    if not include_closed:
        query = query.where(Debt.closed_on.is_(None))
    debts = list(await session.scalars(query.order_by(Debt.name, Debt.id)))
    rates = await rates_for(session, owner, [debt.id for debt in debts])
    response.headers.update(PRIVATE)
    on = today()
    return [view(debt, rates.get(debt.id, []), on) for debt in debts]


@router.post(
    "",
    status_code=201,
    operation_id="createDebt",
    responses=problem_responses(401, 422),
)
async def create_debt(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    response: Response,
    data: DebtCreate,
) -> StoredDebt:
    principal = Decimal(data.original_principal)
    minimum = Decimal(data.minimum_payment)
    if principal <= 0 or minimum < 0 or data.originated_on > today():
        raise HTTPException(status_code=422)
    if data.account_id is not None and not await is_open_liability(
        session, owner, data.account_id, data.currency
    ):
        raise HTTPException(status_code=422)
    await session.execute(insert(User).values(id=owner).on_conflict_do_nothing())
    debt = Debt(
        id=uuid4(),
        owner_id=owner,
        account_id=data.account_id,
        name=data.name,
        currency=data.currency,
        original_principal=principal,
        minimum_payment=minimum,
        term_months=data.term_months,
        originated_on=data.originated_on,
    )
    session.add(debt)
    # Rates reference the debt, and the ORM doesn't know that, so insert the debt first.
    await session.flush()
    session.add(
        DebtRate(
            id=uuid4(),
            owner_id=owner,
            debt_id=debt.id,
            effective_from=data.originated_on,
            annual_rate=Decimal(data.annual_rate),
        )
    )
    audit(session, owner, debt.id, "create")
    return await respond(session, owner, debt, response)


@router.patch("/{debt_id}", operation_id="updateDebt", responses=problem_responses(401, 404, 422))
async def update_debt(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    response: Response,
    debt_id: UUID,
    data: DebtUpdate,
) -> StoredDebt:
    """Rename a debt, change its minimum payment, or close or reopen it."""
    debt = await owned_debt(session, owner, debt_id)
    minimum = None if data.minimum_payment is None else Decimal(data.minimum_payment)
    closing = data.closed is not None and data.closed != (debt.closed_on is not None)
    if (minimum is not None and minimum < 0) or (
        closing and data.closed and today() < debt.originated_on
    ):
        raise HTTPException(status_code=422)
    if data.name is not None and data.name != debt.name:
        debt.name = data.name
        audit(session, owner, debt.id, "rename")
    if minimum is not None and minimum != debt.minimum_payment:
        debt.minimum_payment = minimum
        audit(session, owner, debt.id, "minimum_payment")
    if closing:
        debt.closed_on = today() if data.closed else None
        audit(session, owner, debt.id, "close" if data.closed else "reopen")
    return await respond(session, owner, debt, response)


@router.put(
    "/{debt_id}/rates",
    operation_id="recordDebtRate",
    responses=problem_responses(401, 404, 422),
)
async def record_debt_rate(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    response: Response,
    debt_id: UUID,
    data: DebtRateChange,
) -> StoredDebt:
    """Record the annual rate from a date on. Recording the same date again replaces it."""
    debt = await owned_debt(session, owner, debt_id)
    if debt.closed_on is not None or data.effective_from < debt.originated_on:
        raise HTTPException(status_code=422)
    rate = Decimal(data.annual_rate)
    await session.execute(
        insert(DebtRate)
        .values(
            id=uuid4(),
            owner_id=owner,
            debt_id=debt.id,
            effective_from=data.effective_from,
            annual_rate=rate,
        )
        .on_conflict_do_update(
            index_elements=[DebtRate.owner_id, DebtRate.debt_id, DebtRate.effective_from],
            set_={"annual_rate": rate},
        )
    )
    audit(session, owner, debt.id, "rate")
    return await respond(session, owner, debt, response)
