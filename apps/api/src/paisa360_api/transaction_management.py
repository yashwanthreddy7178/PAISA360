from datetime import UTC, date, datetime, time
from decimal import Decimal
from typing import Annotated, Literal, cast
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.manual_accounts import Amount, Name, manual_accounts
from paisa360_api.modules.ledger.domain.entities import Currency, JournalEntry, Posting
from paisa360_api.modules.ledger.infrastructure.repository import SqlJournalRepository
from paisa360_api.persistence.category_rules import classify, merchant_key
from paisa360_api.persistence.fx import SqlRateStore
from paisa360_api.persistence.models import (
    Account,
    Category,
    LedgerAccount,
    Rule,
    Split,
    Transaction,
    User,
)

router = APIRouter()
ActivityKind = Literal["income", "expense"]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CategoryCreate(Input):
    name: Name
    kind: ActivityKind


class CategoryView(CategoryCreate):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class MerchantRule(Input):
    merchant: Name
    category_id: UUID
    priority: int = Field(default=0, ge=0, le=10000)
    effective_from: date


class ManualTransaction(Input):
    account_id: UUID
    effective_date: date
    kind: ActivityKind
    amount: Amount
    merchant: Name
    category_id: UUID | None = None


class CategoryOverride(Input):
    category_id: UUID | None


class Allocation(Input):
    category_id: UUID
    amount: Amount


class Allocations(Input):
    allocations: Annotated[list[Allocation], Field(max_length=50)]


class TransactionView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    account_id: UUID
    effective_date: date
    kind: Literal["income", "expense", "transfer"]
    amount: Decimal
    currency: Currency
    merchant: str | None
    category_id: UUID | None
    category_overridden: bool
    observation_id: UUID | None


async def require_category(
    session: AsyncSession,
    owner: UUID,
    category_id: UUID,
    kind: str | None = None,
) -> Category:
    category = await session.scalar(
        select(Category).where(
            Category.owner_id == owner,
            Category.id == category_id,
        )
    )
    if category is None:
        raise HTTPException(status_code=404)
    if kind is not None and category.kind != kind:
        raise HTTPException(status_code=422)
    return category


@router.post("/categories", status_code=201, operation_id="createCategory")
async def create_category(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    data: CategoryCreate,
) -> CategoryView:
    await session.execute(insert(User).values(id=owner).on_conflict_do_nothing())
    statement = insert(Category).values(owner_id=owner, name=data.name, kind=data.kind)
    category = await session.scalar(
        statement.on_conflict_do_nothing(
            index_elements=[Category.owner_id, Category.kind, Category.name],
        ).returning(Category)
    )
    if category is None:
        raise HTTPException(status_code=409)
    return CategoryView.model_validate(category)


@router.get("/categories", operation_id="listCategories")
async def list_categories(
    owner: AuthenticatedOwner, session: FinancialSession
) -> list[CategoryView]:
    rows = await session.scalars(
        select(Category)
        .where(Category.owner_id == owner)
        .order_by(
            Category.kind,
            Category.name,
            Category.id,
        )
    )
    return [CategoryView.model_validate(row) for row in rows]


@router.post("/category-rules", status_code=201, operation_id="createMerchantRule")
async def create_merchant_rule(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    data: MerchantRule,
) -> UUID:
    await require_category(session, owner, data.category_id)
    rule = Rule(
        id=uuid4(),
        owner_id=owner,
        category_id=data.category_id,
        priority=data.priority,
        criteria={"merchant": merchant_key(data.merchant)},
        effective_from=data.effective_from,
    )
    session.add(rule)
    return rule.id


async def record_activity(
    session: AsyncSession,
    owner: UUID,
    data: ManualTransaction,
    *,
    import_id: UUID | None = None,
) -> tuple[Transaction, UUID]:
    query = manual_accounts(owner).where(Account.id == data.account_id).with_for_update(of=Account)
    result = (await session.execute(query)).one_or_none()
    if result is None:
        raise HTTPException(status_code=404)
    account, ledger = result
    amount = Decimal(data.amount)
    assert account.opened_on is not None
    if (
        amount <= 0
        or account.closed_on is not None
        or not account.opened_on <= data.effective_date <= datetime.now(UTC).date()
    ):
        raise HTTPException(status_code=422)
    category_id = data.category_id
    if category_id is None:
        category_id = await classify(session, owner, data.merchant, data.kind, data.effective_date)
    else:
        await require_category(session, owner, category_id, data.kind)
    currency = cast(Currency, account.currency)
    transaction = Transaction(
        id=uuid4(),
        owner_id=owner,
        account_id=account.id,
        import_id=import_id,
        effective_date=data.effective_date,
        kind=data.kind,
        amount=amount,
        currency=currency,
        merchant=data.merchant,
        category_id=category_id,
        category_overridden=data.category_id is not None,
    )
    counterpart = LedgerAccount(
        id=uuid4(),
        owner_id=owner,
        currency=currency,
        name=data.kind.title(),
        kind=data.kind,
    )
    session.add_all([transaction, counterpart])
    await session.flush()
    signed = amount if data.kind == "income" else amount.copy_negate()
    quote = await SqlRateStore(session).latest_row(
        currency,
        "USD" if currency == "INR" else "INR",
        min(datetime.now(UTC), datetime.combine(data.effective_date, time.max, UTC)),
    )
    entry_id = uuid4()
    await SqlJournalRepository(session).append(
        JournalEntry(
            entry_id,
            owner,
            data.effective_date,
            (
                Posting(ledger.id, currency, signed),
                Posting(counterpart.id, currency, signed.copy_negate()),
            ),
            transaction_id=transaction.id,
            fx_rate_id=quote.id if quote is not None else None,
        )
    )
    return transaction, entry_id


@router.post("/transactions", status_code=201, operation_id="recordManualTransaction")
async def record_manual_transaction(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    data: ManualTransaction,
) -> TransactionView:
    row, _ = await record_activity(session, owner, data)
    return TransactionView.model_validate(row)


@router.get("/transactions", operation_id="listTransactions")
async def list_transactions(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    after: UUID | None = None,
) -> list[TransactionView]:
    query = select(Transaction).where(Transaction.owner_id == owner)
    if after is not None:
        query = query.where(Transaction.id > after)
    rows = await session.scalars(query.order_by(Transaction.id).limit(limit))
    return [TransactionView.model_validate(row) for row in rows]


async def lock_transaction(session: AsyncSession, owner: UUID, transaction_id: UUID) -> Transaction:
    transaction = await session.scalar(
        select(Transaction)
        .where(
            Transaction.owner_id == owner,
            Transaction.id == transaction_id,
        )
        .with_for_update()
    )
    if transaction is None:
        raise HTTPException(status_code=404)
    if transaction.kind == "transfer":
        raise HTTPException(status_code=422)
    return transaction


@router.put("/transactions/{transaction_id}/category", operation_id="overrideCategory")
async def override_category(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    transaction_id: UUID,
    data: CategoryOverride,
) -> TransactionView:
    row = await lock_transaction(session, owner, transaction_id)
    if data.category_id is not None:
        await require_category(session, owner, data.category_id, row.kind)
    row.category_id = data.category_id
    row.category_overridden = True
    return TransactionView.model_validate(row)


@router.put("/transactions/{transaction_id}/splits", operation_id="replaceTransactionSplits")
async def replace_splits(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    transaction_id: UUID,
    data: Allocations,
) -> Allocations:
    row = await lock_transaction(session, owner, transaction_id)
    amounts = [Decimal(split.amount) for split in data.allocations]
    if amounts and (
        len(amounts) < 2
        or sum(amounts) != row.amount
        or any(not amount or amount.is_signed() != row.amount.is_signed() for amount in amounts)
    ):
        raise HTTPException(status_code=422)
    for category_id in {split.category_id for split in data.allocations}:
        await require_category(session, owner, category_id, row.kind)
    await session.execute(
        delete(Split).where(
            Split.owner_id == owner,
            Split.transaction_id == transaction_id,
        )
    )
    session.add_all(
        [
            Split(
                owner_id=owner,
                transaction_id=transaction_id,
                currency=row.currency,
                category_id=split.category_id,
                amount=amount,
            )
            for split, amount in zip(data.allocations, amounts, strict=True)
        ]
    )
    return data


@router.get("/transactions/{transaction_id}/splits", operation_id="listTransactionSplits")
async def list_splits(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    transaction_id: UUID,
) -> Allocations:
    await lock_transaction(session, owner, transaction_id)
    rows = await session.scalars(
        select(Split)
        .where(
            Split.owner_id == owner,
            Split.transaction_id == transaction_id,
        )
        .order_by(Split.id)
    )
    return Allocations(
        allocations=[
            Allocation(category_id=row.category_id, amount=format(row.amount, "f")) for row in rows
        ]
    )
