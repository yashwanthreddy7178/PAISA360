from collections import defaultdict
from datetime import date
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy import and_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.decimals import DecimalText
from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.manual_accounts import Amount
from paisa360_api.modules.ledger.domain.entities import Currency
from paisa360_api.persistence.models import Budget, Category, Split, Transaction
from paisa360_api.transaction_management import Input, require_category

router = APIRouter(prefix="/budgets")


class BudgetTarget(Input):
    category_id: UUID
    month: date
    currency: Currency
    planned: Amount
    rollover: bool = False


class BudgetActual(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    category_id: UUID
    category: str
    currency: Currency
    month: date
    planned: DecimalText
    actual: DecimalText
    carried: DecimalText
    variance: DecimalText
    rollover: bool


def next_month(month: date) -> date:
    if month.day != 1 or (month.year == 9999 and month.month == 12):
        raise HTTPException(status_code=422)
    return date(month.year + (month.month == 12), month.month % 12 + 1, 1)


async def activity_allocations(
    session: AsyncSession,
    owner: UUID,
    start: date,
    end: date,
) -> list[tuple[Transaction, UUID | None, Decimal]]:
    rows = await session.execute(
        select(Transaction, Split)
        .outerjoin(
            Split,
            and_(
                Split.owner_id == Transaction.owner_id,
                Split.transaction_id == Transaction.id,
            ),
        )
        .where(
            Transaction.owner_id == owner,
            Transaction.kind.in_(("income", "expense")),
            Transaction.effective_date >= start,
            Transaction.effective_date < end,
        )
        .order_by(Transaction.effective_date, Transaction.id, Split.id)
    )
    return [
        (row, split.category_id, split.amount)
        if split is not None
        else (row, row.category_id, row.amount)
        for row, split in rows
    ]


@router.put("", operation_id="setBudgetTarget")
async def set_budget_target(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    data: BudgetTarget,
) -> BudgetTarget:
    next_month(data.month)
    planned = Decimal(data.planned)
    if planned < 0:
        raise HTTPException(status_code=422)
    await require_category(session, owner, data.category_id, "expense")
    statement = insert(Budget).values(
        owner_id=owner,
        category_id=data.category_id,
        currency=data.currency,
        period_start=data.month,
        planned_amount=planned,
        rollover=data.rollover,
    )
    await session.execute(
        statement.on_conflict_do_update(
            index_elements=[
                Budget.owner_id,
                Budget.category_id,
                Budget.currency,
                Budget.period_start,
            ],
            set_={"planned_amount": planned, "rollover": data.rollover},
        )
    )
    return data


@router.get("", operation_id="listMonthlyBudgets")
async def list_monthly_budgets(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    month: date,
) -> list[BudgetActual]:
    end = next_month(month)
    rows = (
        await session.execute(
            select(Budget, Category.name)
            .join(
                Category,
                and_(Category.owner_id == Budget.owner_id, Category.id == Budget.category_id),
            )
            .where(Budget.owner_id == owner, Budget.period_start <= month)
            .order_by(Budget.period_start, Category.name, Budget.currency)
        )
    ).all()
    if not rows:
        return []
    actuals: dict[tuple[UUID, str, date], Decimal] = defaultdict(Decimal)
    for row, category_id, amount in await activity_allocations(
        session, owner, rows[0][0].period_start, end
    ):
        if row.kind == "expense" and category_id is not None:
            actuals[category_id, row.currency, row.effective_date.replace(day=1)] += amount
    prior: dict[tuple[UUID, str], tuple[date, Decimal]] = {}
    results = []
    for target, name in rows:
        key = (target.category_id, target.currency)
        carried = Decimal(0)
        previous = prior.get(key)
        if target.rollover and previous and next_month(previous[0]) == target.period_start:
            carried = previous[1]
        actual = actuals[*key, target.period_start]
        variance = target.planned_amount + carried - actual
        prior[key] = (target.period_start, max(Decimal(0), variance))
        if target.period_start == month:
            results.append(
                BudgetActual(
                    category_id=target.category_id,
                    category=name,
                    currency=target.currency,
                    month=month,
                    planned=target.planned_amount,
                    actual=actual,
                    carried=carried,
                    variance=variance,
                    rollover=target.rollover,
                )
            )
    return results
