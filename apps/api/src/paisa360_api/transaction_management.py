from calendar import monthrange
from dataclasses import dataclass
from datetime import UTC, date, datetime, time
from decimal import Decimal
from typing import Annotated, Any, Literal, cast
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import ColumnElement, Select, and_, delete, distinct, func, or_, select, union_all
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.decimals import DecimalText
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
    amount: DecimalText
    currency: Currency
    merchant: str | None
    category_id: UUID | None
    category_overridden: bool
    observation_id: UUID | None


class ListedTransaction(TransactionView):
    """A transaction in the list. TransactionView stays unchanged for the write endpoints."""

    split: bool = Field(description="Whether the amount is allocated across categories.")


class MonthlyActivity(BaseModel):
    """Income and spending for one month in one currency. Transfers are left out."""

    month: Annotated[str, Field(pattern=r"^[0-9]{4}-[0-9]{2}$")]
    currency: Currency
    income: DecimalText
    expenses: DecimalText
    transactions: int


@dataclass(frozen=True)
class TransactionFilters:
    start: date | None
    end: date | None
    account_id: UUID | None
    category_id: UUID | None


def transaction_filters(
    month: Annotated[
        str | None,
        Query(
            pattern=r"^[1-9][0-9]{3}-(0[1-9]|1[0-2])$",
            description="A calendar month, such as 2026-11. Not combined with start or end.",
        ),
    ] = None,
    start: Annotated[date | None, Query(description="First effective date, inclusive.")] = None,
    end: Annotated[date | None, Query(description="Last effective date, inclusive.")] = None,
    account_id: Annotated[
        UUID | None, Query(description="Activity on this account, including transfers into it.")
    ] = None,
    category_id: Annotated[
        UUID | None, Query(description="Activity in this category, including split allocations.")
    ] = None,
) -> TransactionFilters:
    if month is not None:
        if start is not None or end is not None:
            raise HTTPException(status_code=422)
        year, number = (int(part) for part in month.split("-"))
        start, end = date(year, number, 1), date(year, number, monthrange(year, number)[1])
    if start is not None and end is not None and start > end:
        raise HTTPException(status_code=422)
    return TransactionFilters(start, end, account_id, category_id)


Filters = Annotated[TransactionFilters, Depends(transaction_filters)]


def split_link() -> Select[tuple[UUID]]:
    return select(Split.id).where(
        Split.owner_id == Transaction.owner_id, Split.transaction_id == Transaction.id
    )


def apply_filters[T: tuple[object, ...]](
    query: Select[T], filters: TransactionFilters
) -> Select[T]:
    """Date and account filters. The category filter depends on how splits are counted."""
    if filters.start is not None:
        query = query.where(Transaction.effective_date >= filters.start)
    if filters.end is not None:
        query = query.where(Transaction.effective_date <= filters.end)
    if filters.account_id is not None:
        query = query.where(
            or_(
                Transaction.account_id == filters.account_id,
                Transaction.destination_account_id == filters.account_id,
            )
        )
    return query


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
    filters: Filters,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    after: Annotated[
        UUID | None, Query(description="The last transaction ID of the previous page.")
    ] = None,
) -> list[ListedTransaction]:
    """Newest first: by effective date, then ID, both descending."""
    query = apply_filters(
        select(Transaction, split_link().exists().label("split")).where(
            Transaction.owner_id == owner
        ),
        filters,
    )
    if filters.category_id is not None:
        # As budgets and reports count it: a split transaction belongs to its split
        # categories, and an unsplit one to its own category.
        query = query.where(
            or_(
                split_link().where(Split.category_id == filters.category_id).exists(),
                and_(Transaction.category_id == filters.category_id, ~split_link().exists()),
            )
        )
    if after is not None:
        cursor = await session.scalar(
            select(Transaction.effective_date).where(
                Transaction.owner_id == owner, Transaction.id == after
            )
        )
        if cursor is None:
            raise HTTPException(status_code=422)
        query = query.where(
            or_(
                Transaction.effective_date < cursor,
                and_(Transaction.effective_date == cursor, Transaction.id < after),
            )
        )
    rows = await session.execute(
        query.order_by(Transaction.effective_date.desc(), Transaction.id.desc()).limit(limit)
    )
    return [
        ListedTransaction(**TransactionView.model_validate(row).model_dump(), split=split)
        for row, split in rows
    ]


@router.get("/transactions/summary", operation_id="summarizeTransactions")
async def summarize_transactions(
    owner: AuthenticatedOwner, session: FinancialSession, filters: Filters
) -> list[MonthlyActivity]:
    """Monthly income and spending in each currency, oldest month first.

    Split transactions count by allocation, as in budgets and reports, so a category
    filter counts only the matching splits.
    """
    activity = and_(Transaction.owner_id == owner, Transaction.kind.in_(("income", "expense")))
    columns = (
        Transaction.id,
        Transaction.effective_date,
        Transaction.currency,
        Transaction.kind,
    )
    split_rows = apply_filters(
        select(*columns, Split.category_id, Split.amount)
        .join(
            Split,
            and_(Split.owner_id == Transaction.owner_id, Split.transaction_id == Transaction.id),
        )
        .where(activity),
        filters,
    )
    whole_rows = apply_filters(
        select(*columns, Transaction.category_id, Transaction.amount).where(
            activity, ~split_link().exists()
        ),
        filters,
    )
    allocation = union_all(split_rows, whole_rows).subquery()
    month = func.to_char(allocation.c.effective_date, "YYYY-MM")

    def total(kind: str) -> ColumnElement[Any]:
        return func.coalesce(
            func.sum(allocation.c.amount).filter(allocation.c.kind == kind), Decimal(0)
        )

    query = (
        select(
            month,
            allocation.c.currency,
            total("income"),
            total("expense"),
            func.count(distinct(allocation.c.id)),
        )
        .group_by(month, allocation.c.currency)
        .order_by(month, allocation.c.currency)
    )
    if filters.category_id is not None:
        query = query.where(allocation.c.category_id == filters.category_id)
    rows = await session.execute(query)
    return [
        MonthlyActivity(
            month=period,
            currency=cast(Currency, currency),
            income=income,
            expenses=expenses,
            transactions=count,
        )
        for period, currency, income, expenses, count in rows
    ]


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
