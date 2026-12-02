from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Literal, cast
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, ConfigDict
from sqlalchemy import and_, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.budgets import activity_allocations
from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.financial import PRIVATE, serialize_csv
from paisa360_api.manual_accounts import balances
from paisa360_api.modules.accounts.domain.balances import PLAID_CACHED_BALANCE_SOURCE
from paisa360_api.modules.accounts.domain.money import Money
from paisa360_api.modules.accounts.infrastructure.balances import SqlBalanceRepository
from paisa360_api.modules.ledger.domain.entities import Currency
from paisa360_api.persistence.fx import SqlRateStore
from paisa360_api.persistence.models import (
    Account,
    Category,
    FxRate,
    Income,
    JournalEntry,
    LedgerAccount,
    RecurringExpense,
    Transaction,
)
from paisa360_api.recurring_expenses import Suggestion

router = APIRouter()


class Quote(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    base_currency: Currency
    quote_currency: Currency
    rate: Decimal
    source: str
    effective_at: datetime


class BalanceQuote(Quote):
    stale: bool


class BalanceLine(BaseModel):
    account_id: UUID
    name: str
    currency: Currency
    kind: str | None
    amount: Decimal | None
    source: str
    effective_at: datetime | None
    observed_at: datetime | None
    status: Literal["fresh", "stale", "missing"]
    valued_amount: Decimal | None
    fx: BalanceQuote | None


class NetWorth(BaseModel):
    as_of: date
    currency: Currency
    assets: Decimal | None
    liabilities: Decimal | None
    net_worth: Decimal | None
    complete: bool
    accounts: list[BalanceLine]


class ActivityTotal(BaseModel):
    category_id: UUID | None
    category: str | None
    kind: str
    currency: Currency
    amount: Decimal
    valued_amount: Decimal | None
    sources: list[str]
    quotes: list[Quote]


class Report(BaseModel):
    start: date
    end_exclusive: date
    currency: Currency
    income: Decimal | None
    expenses: Decimal | None
    expected_payroll: dict[str, Decimal]
    categories: list[ActivityTotal]
    opening_net_worth: NetWorth
    closing_net_worth: NetWorth


class Dashboard(BaseModel):
    report: Report
    upcoming_bills: list[Suggestion]


class HistoricalValuation:
    def __init__(self, session: AsyncSession, target: Currency) -> None:
        self.rates = SqlRateStore(session)
        self.target = target
        self.cache: dict[tuple[str, date], Quote | None] = {}

    async def value(
        self, amount: Decimal, currency: str, day: date, pinned: Quote | None = None
    ) -> tuple[Decimal | None, Quote | None]:
        if currency == self.target:
            return amount, None
        if pinned is not None:
            return Money(amount, pinned.base_currency).convert(
                self.target, pinned.rate
            ).amount, pinned
        key = (currency, day)
        if key not in self.cache:
            row = await self.rates.latest_row(
                currency, self.target, min(datetime.now(UTC), datetime.combine(day, time.max, UTC))
            )
            self.cache[key] = Quote.model_validate(row) if row is not None else None
        quote = self.cache[key]
        if quote is None:
            return None, None
        return Money(amount, quote.base_currency).convert(self.target, quote.rate).amount, quote


async def net_worth(
    session: AsyncSession,
    owner: UUID,
    day: date,
    valuation: HistoricalValuation,
) -> NetWorth:
    cutoff = min(datetime.now(UTC), datetime.combine(day, time.max, UTC))
    rows = (
        await session.execute(
            select(Account, LedgerAccount)
            .outerjoin(
                LedgerAccount,
                and_(
                    LedgerAccount.owner_id == Account.owner_id,
                    LedgerAccount.account_id == Account.id,
                ),
            )
            .where(
                Account.owner_id == owner,
                or_(Account.opened_on.is_(None), Account.opened_on <= day),
            )
            .order_by(Account.name, Account.id)
        )
    ).all()
    totals = await balances(
        session, owner, [ledger.id for _, ledger in rows if ledger is not None], day
    )
    snapshots = SqlBalanceRepository(session)
    lines = []
    assets = liabilities = Decimal(0)
    complete = True
    for account, ledger in rows:
        kind = ledger.kind if ledger is not None else account.linked_kind
        effective = observed = None
        status: Literal["fresh", "stale", "missing"] = "missing"
        amount = None
        if account.opened_on is not None and ledger is not None:
            amount = totals.get(ledger.id, Decimal(0))
            if kind == "liability":
                amount = amount.copy_negate()
            source, status = "ledger", "fresh"
            effective = cutoff
        else:
            source = "missing_balance"
            snapshot = await snapshots.latest(owner_id=owner, account_id=account.id, as_of=cutoff)
            if snapshot is not None:
                report = snapshot.report
                amount, source = report.amount, report.source
                effective, observed = report.effective_at, report.observed_at
                status = (
                    "stale"
                    if (
                        source == PLAID_CACHED_BALANCE_SOURCE
                        or cutoff - effective > timedelta(days=2)
                    )
                    else "fresh"
                )
        valued, quote = (
            await valuation.value(amount, account.currency, day)
            if amount is not None
            else (None, None)
        )
        if valued is None or kind not in ("asset", "liability"):
            complete = False
        elif kind == "asset":
            assets += valued
        else:
            liabilities += valued
        lines.append(
            BalanceLine(
                account_id=account.id,
                name=account.name,
                currency=account.currency,
                kind=kind,
                amount=amount,
                source=source,
                effective_at=effective,
                observed_at=observed,
                status=status,
                valued_amount=valued,
                fx=None
                if quote is None
                else BalanceQuote(
                    **quote.model_dump(), stale=cutoff - quote.effective_at > timedelta(days=2)
                ),
            )
        )
    return NetWorth(
        as_of=day,
        currency=valuation.target,
        assets=assets if complete else None,
        liabilities=liabilities if complete else None,
        net_worth=assets - liabilities if complete else None,
        complete=complete,
        accounts=lines,
    )


async def build_report(
    session: AsyncSession,
    owner: UUID,
    start: date,
    end: date,
    currency: Currency,
) -> Report:
    if start <= date.min or not 0 < (end - start).days <= 3660:
        raise HTTPException(status_code=422)
    await session.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"))
    valuation = HistoricalValuation(session, currency)
    categories = dict(
        (
            await session.execute(
                select(Category.id, Category.name).where(Category.owner_id == owner)
            )
        )
        .tuples()
        .all()
    )
    grouped: dict[tuple[str, str, UUID | None], ActivityTotal] = {}
    running: dict[UUID, tuple[Decimal, Decimal]] = {}
    allocations = await activity_allocations(session, owner, start, end)
    pinned: dict[UUID, Quote] = {}
    if allocations:
        rows = await session.execute(
            select(JournalEntry.transaction_id, FxRate)
            .join(FxRate, JournalEntry.fx_rate_id == FxRate.id)
            .join(
                Transaction,
                and_(
                    JournalEntry.transaction_id == Transaction.id,
                    JournalEntry.owner_id == Transaction.owner_id,
                ),
            )
            .where(
                JournalEntry.owner_id == owner,
                Transaction.effective_date >= start,
                Transaction.effective_date < end,
                JournalEntry.reverses_entry_id.is_(None),
                FxRate.quote_currency == currency,
            )
            .order_by(JournalEntry.recorded_at, JournalEntry.id)
        )
        for transaction_id, rate in rows:
            if transaction_id is not None and transaction_id not in pinned:
                pinned[transaction_id] = Quote.model_validate(rate)
    for row, category_id, amount in allocations:
        key = (row.kind, row.currency, category_id)
        total = grouped.get(key)
        if total is None:
            total = ActivityTotal(
                category_id=category_id,
                category=categories.get(category_id) if category_id else None,
                kind=row.kind,
                currency=cast(Currency, row.currency),
                amount=Decimal(0),
                valued_amount=Decimal(0),
                sources=[],
                quotes=[],
            )
            grouped[key] = total
        total.amount += amount
        prior_native, prior_valued = running.get(row.id, (Decimal(0), Decimal(0)))
        native = prior_native + amount
        saved_quote = pinned.get(row.id)
        if saved_quote is not None and saved_quote.base_currency != row.currency:
            saved_quote = None
        valued, quote = await valuation.value(native, row.currency, row.effective_date, saved_quote)
        if valued is not None:
            running[row.id] = (native, valued)
            valued -= prior_valued
        total.valued_amount = (
            None if valued is None or total.valued_amount is None else total.valued_amount + valued
        )
        source = "provider" if row.observation_id else "statement" if row.import_id else "ledger"
        if source not in total.sources:
            total.sources.append(source)
        if quote is not None and quote not in total.quotes:
            total.quotes.append(quote)

    def total_for(kind: str) -> Decimal | None:
        amounts = [item.valued_amount for item in grouped.values() if item.kind == kind]
        return (
            None
            if None in amounts
            else sum((amount for amount in amounts if amount is not None), Decimal(0))
        )

    payroll: dict[str, Decimal] = defaultdict(Decimal)
    rows = await session.execute(
        select(Income.currency, Income.expected_amount).where(
            Income.owner_id == owner,
            Income.expected_on >= start,
            Income.expected_on < end,
        )
    )
    for denomination, net in rows:
        payroll[denomination] += net
    return Report(
        start=start,
        end_exclusive=end,
        currency=currency,
        income=total_for("income"),
        expenses=total_for("expense"),
        expected_payroll=payroll,
        categories=list(grouped.values()),
        opening_net_worth=await net_worth(session, owner, start - timedelta(days=1), valuation),
        closing_net_worth=await net_worth(session, owner, end - timedelta(days=1), valuation),
    )


@router.get(
    "/reports/financial",
    operation_id="getFinancialReport",
    response_model=Report,
    responses={200: {"content": {"text/csv": {"schema": {"type": "string"}}}}},
)
async def financial_report(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    response: Response,
    start: date,
    end: date,
    currency: Currency = "USD",
    format: Literal["json", "csv"] = "json",
) -> Report | Response:
    report = await build_report(session, owner, start, end, currency)
    response.headers.update(PRIVATE)
    if format == "json":
        return report
    period = {"start": start, "end_exclusive": end, "valuation_currency": currency}
    records = {
        "cash_flow": [{**period, "income": report.income, "expenses": report.expenses}],
        "category": [
            {
                **period,
                **item.model_dump(mode="json"),
                "amount": item.amount,
                "valued_amount": item.valued_amount,
            }
            for item in report.categories
        ],
        "net_worth": [
            {**period, **item.model_dump(exclude={"accounts"})}
            for item in (report.opening_net_worth, report.closing_net_worth)
        ],
        "balance": [
            {
                **period,
                "as_of": item.as_of,
                **line.model_dump(mode="json"),
                "amount": line.amount,
                "valued_amount": line.valued_amount,
            }
            for item in (report.opening_net_worth, report.closing_net_worth)
            for line in item.accounts
        ],
    }
    return Response(
        serialize_csv(records, datetime.now(UTC).isoformat()),
        media_type="text/csv",
        headers={
            **PRIVATE,
            "Content-Disposition": 'attachment; filename="paisa360-report.csv"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/dashboard", operation_id="getDashboard")
async def dashboard(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    response: Response,
    currency: Currency = "USD",
) -> Dashboard:
    today = datetime.now(UTC).date()
    report = await build_report(
        session, owner, today.replace(day=1), today + timedelta(days=1), currency
    )
    bills = await session.scalars(
        select(RecurringExpense)
        .where(
            RecurringExpense.owner_id == owner,
            RecurringExpense.dismissed.is_(False),
            RecurringExpense.next_on >= today,
            RecurringExpense.next_on <= today + timedelta(days=30),
        )
        .order_by(RecurringExpense.next_on, RecurringExpense.id)
    )
    response.headers.update(PRIVATE)
    return Dashboard(
        report=report, upcoming_bills=[Suggestion.model_validate(row) for row in bills]
    )
