from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Annotated, Literal, cast
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import Select, and_, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.decimals import DecimalText
from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.financial import PRIVATE
from paisa360_api.modules.ledger.domain.entities import Currency, JournalEntry, Posting
from paisa360_api.modules.ledger.infrastructure.repository import SqlJournalRepository
from paisa360_api.persistence.models import Account, AuditLog, JournalPosting, LedgerAccount, User
from paisa360_api.persistence.models import JournalEntry as EntryRow

router = APIRouter(prefix="/manual-accounts")
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Amount = Annotated[str, Field(strict=True, pattern=r"^-?(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?$")]
AccountKind = Literal["asset", "liability"]


class ManualAccountCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Name
    currency: Currency
    kind: AccountKind
    opening_balance: Amount
    opened_on: date


class ManualAccountUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Name | None = None
    archived: bool | None = None


class ManualAccount(BaseModel):
    id: UUID
    name: str
    currency: Currency
    kind: AccountKind
    opening_balance: DecimalText
    balance: DecimalText
    opened_on: date
    archived_on: date | None
    source: Literal["manual"] = "manual"


def view(account: Account, ledger: LedgerAccount, signed_balance: Decimal) -> ManualAccount:
    assert account.opening_balance is not None and account.opened_on is not None
    return ManualAccount(
        id=account.id,
        name=account.name,
        currency=cast(Currency, account.currency),
        kind=cast(AccountKind, ledger.kind),
        opening_balance=account.opening_balance,
        balance=signed_balance if ledger.kind == "asset" else signed_balance.copy_negate(),
        opened_on=account.opened_on,
        archived_on=account.closed_on,
    )


def manual_accounts(owner: UUID) -> Select[tuple[Account, LedgerAccount]]:
    return (
        select(Account, LedgerAccount)
        .join(
            LedgerAccount,
            and_(
                LedgerAccount.owner_id == Account.owner_id, LedgerAccount.account_id == Account.id
            ),
        )
        .where(Account.owner_id == owner, Account.opened_on.is_not(None))
    )


async def balances(
    session: AsyncSession,
    owner: UUID,
    ledger_ids: list[UUID],
    as_of: date | None = None,
) -> dict[UUID, Decimal]:
    effective_on = as_of or datetime.now(UTC).date()
    rows = await session.execute(
        select(JournalPosting.ledger_account_id, func.sum(JournalPosting.amount))
        .join(
            EntryRow,
            and_(
                EntryRow.owner_id == JournalPosting.owner_id, EntryRow.id == JournalPosting.entry_id
            ),
        )
        .where(JournalPosting.owner_id == owner, JournalPosting.ledger_account_id.in_(ledger_ids))
        .where(EntryRow.effective_date <= effective_on)
        .group_by(JournalPosting.ledger_account_id)
    )
    return {ledger_id: total for ledger_id, total in rows}


@router.post("", status_code=201, operation_id="createManualAccount")
async def create_manual_account(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    data: ManualAccountCreate,
    response: Response,
) -> ManualAccount:
    today = datetime.now(UTC).date()
    opening = Decimal(data.opening_balance)
    if data.opened_on > today or (data.kind == "liability" and opening < 0):
        raise HTTPException(status_code=422)
    await session.execute(insert(User).values(id=owner).on_conflict_do_nothing())
    account = Account(
        id=uuid4(),
        owner_id=owner,
        name=data.name,
        currency=data.currency,
        opened_on=data.opened_on,
        opening_balance=opening,
    )
    session.add(account)
    await session.flush()
    ledger = LedgerAccount(
        id=uuid4(),
        account_id=account.id,
        owner_id=owner,
        name=data.name,
        currency=data.currency,
        kind=data.kind,
    )
    session.add(ledger)
    signed = opening if data.kind == "asset" else opening.copy_negate()
    if signed:
        equity = LedgerAccount(
            id=uuid4(),
            owner_id=owner,
            currency=data.currency,
            name="Opening balance equity",
            kind="equity",
        )
        session.add(equity)
        await session.flush()
        await SqlJournalRepository(session).append(
            JournalEntry(
                uuid4(),
                owner,
                data.opened_on,
                (
                    Posting(ledger.id, data.currency, signed),
                    Posting(equity.id, data.currency, signed.copy_negate()),
                ),
            )
        )
    session.add(
        AuditLog(
            owner_id=owner,
            actor_id=owner,
            entity_id=account.id,
            entity_type="account",
            action="create",
        )
    )
    response.headers.update(PRIVATE)
    return view(account, ledger, signed)


@router.get("", operation_id="listManualAccounts")
async def list_manual_accounts(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    response: Response,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    after: UUID | None = None,
) -> list[ManualAccount]:
    query = manual_accounts(owner)
    if after is not None:
        query = query.where(Account.id > after)
    rows = (await session.execute(query.order_by(Account.id).limit(limit))).all()
    totals = await balances(session, owner, [ledger.id for _, ledger in rows])
    response.headers.update(PRIVATE)
    return [view(account, ledger, totals.get(ledger.id, Decimal(0))) for account, ledger in rows]


@router.get("/{account_id}", operation_id="getManualAccount")
async def get_manual_account(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    response: Response,
    account_id: UUID,
) -> ManualAccount:
    row = (
        await session.execute(manual_accounts(owner).where(Account.id == account_id))
    ).one_or_none()
    if row is None:
        raise HTTPException(status_code=404)
    account, ledger = row
    totals = await balances(session, owner, [ledger.id])
    response.headers.update(PRIVATE)
    return view(account, ledger, totals.get(ledger.id, Decimal(0)))


@router.patch("/{account_id}", operation_id="updateManualAccount")
async def update_manual_account(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    response: Response,
    account_id: UUID,
    data: ManualAccountUpdate,
) -> ManualAccount:
    query = manual_accounts(owner).where(Account.id == account_id).with_for_update(of=Account)
    row = (await session.execute(query)).one_or_none()
    if row is None:
        raise HTTPException(status_code=404)
    account, ledger = row
    if data.name is not None and data.name != account.name:
        account.name = ledger.name = data.name
        session.add(
            AuditLog(
                owner_id=owner,
                actor_id=owner,
                entity_id=account.id,
                entity_type="account",
                action="rename",
            )
        )
    if data.archived is not None and data.archived != (account.closed_on is not None):
        account.closed_on = datetime.now(UTC).date() if data.archived else None
        session.add(
            AuditLog(
                owner_id=owner,
                actor_id=owner,
                entity_id=account.id,
                entity_type="account",
                action="archive" if data.archived else "restore",
            )
        )
    totals = await balances(session, owner, [ledger.id])
    response.headers.update(PRIVATE)
    return view(account, ledger, totals.get(ledger.id, Decimal(0)))
