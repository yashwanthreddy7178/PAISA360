from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.decimals import DecimalText
from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.manual_accounts import Name
from paisa360_api.modules.ledger.domain.entities import Currency
from paisa360_api.persistence.category_rules import merchant_key
from paisa360_api.persistence.models import RecurringExpense, Transaction
from paisa360_api.transaction_management import Input

router = APIRouter(prefix="/recurring-expenses")


class Suggestion(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    account_id: UUID
    merchant: str
    currency: Currency
    amount: DecimalText
    next_on: date


class Decision(Input):
    account_id: UUID
    merchant: Name
    dismissed: bool


async def detect_suggestions(
    session: AsyncSession,
    owner: UUID,
    today: date,
) -> list[Suggestion]:
    rows = await session.scalars(
        select(Transaction)
        .where(
            Transaction.owner_id == owner,
            Transaction.kind == "expense",
            Transaction.amount > 0,
            Transaction.merchant.is_not(None),
            Transaction.effective_date <= today,
            Transaction.effective_date >= today - timedelta(days=370),
        )
        .order_by(Transaction.effective_date, Transaction.id)
    )
    grouped: dict[tuple[UUID, str], list[Transaction]] = defaultdict(list)
    for row in rows:
        assert row.merchant is not None
        grouped[row.account_id, merchant_key(row.merchant)].append(row)
    suggestions = []
    for group in grouped.values():
        if len(group) < 3:
            continue
        first, middle, last = group[-3:]
        gaps = (
            (middle.effective_date - first.effective_date).days,
            (last.effective_date - middle.effective_date).days,
        )
        amounts = [first.amount, middle.amount, last.amount]
        if min(gaps) < 6 or max(gaps) > 95 or max(gaps) - min(gaps) > 4:
            continue
        if max(amounts) - min(amounts) > max(Decimal("0.50"), min(amounts) * Decimal("0.05")):
            continue
        next_on = last.effective_date + timedelta(days=round(sum(gaps) / 2))
        if next_on < today:
            continue
        suggestions.append(
            Suggestion.model_validate(
                {
                    "account_id": last.account_id,
                    "merchant": last.merchant,
                    "currency": last.currency,
                    "amount": sorted(amounts)[1],
                    "next_on": next_on,
                }
            )
        )
    return sorted(suggestions, key=lambda item: (item.next_on, item.merchant, item.account_id))


@router.get("/suggestions", operation_id="listRecurringSuggestions")
async def list_suggestions(
    owner: AuthenticatedOwner, session: FinancialSession
) -> list[Suggestion]:
    decisions = await session.execute(
        select(RecurringExpense.account_id, RecurringExpense.merchant_key).where(
            RecurringExpense.owner_id == owner,
        )
    )
    decided = {(account_id, key) for account_id, key in decisions}
    return [
        item
        for item in await detect_suggestions(session, owner, datetime.now(UTC).date())
        if (item.account_id, merchant_key(item.merchant)) not in decided
    ]


@router.put("/decision", operation_id="reviewRecurringSuggestion")
async def review_suggestion(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    data: Decision,
) -> Suggestion:
    key = merchant_key(data.merchant)
    existing = await session.scalar(
        select(RecurringExpense)
        .where(
            RecurringExpense.owner_id == owner,
            RecurringExpense.account_id == data.account_id,
            RecurringExpense.merchant_key == key,
        )
        .with_for_update()
    )
    if existing is not None:
        existing.dismissed = data.dismissed
        return Suggestion.model_validate(existing)
    item = next(
        (
            candidate
            for candidate in await detect_suggestions(session, owner, datetime.now(UTC).date())
            if candidate.account_id == data.account_id and merchant_key(candidate.merchant) == key
        ),
        None,
    )
    if item is None:
        raise HTTPException(status_code=404)
    statement = insert(RecurringExpense).values(
        owner_id=owner,
        merchant_key=key,
        dismissed=data.dismissed,
        **item.model_dump(),
    )
    await session.execute(
        statement.on_conflict_do_update(
            index_elements=[
                RecurringExpense.owner_id,
                RecurringExpense.account_id,
                RecurringExpense.merchant_key,
            ],
            set_={"dismissed": data.dismissed},
        )
    )
    return item
