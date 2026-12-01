from datetime import datetime, timedelta
from decimal import ROUND_HALF_EVEN, Decimal, localcontext
from uuid import UUID

from paisa360_api.modules.accounts.application.ports import AccountRepository, BalanceRepository
from paisa360_api.modules.accounts.domain.balances import (
    PLAID_CACHED_BALANCE_SOURCE,
    BalanceReport,
    BalanceSnapshot,
    BalanceStatus,
    BalanceView,
)
from paisa360_api.modules.accounts.domain.entities import Currency


def _require_timestamp(value: datetime) -> None:
    if value.utcoffset() is None:
        raise ValueError("Balance timestamps must include a time zone.")


async def record_balance(repository: BalanceRepository, report: BalanceReport) -> BalanceSnapshot:
    _require_timestamp(report.effective_at)
    _require_timestamp(report.observed_at)
    if report.effective_at > report.observed_at:
        raise ValueError("A reported balance cannot take effect after observation.")
    if not report.source.strip() or report.source == "legacy":
        raise ValueError("A balance report requires an identified source.")
    amount = report.amount
    if not amount.is_finite() or amount.copy_abs() >= Decimal(10000000000000000):
        raise ValueError("Balance must be finite and fit NUMERIC(24,8).")
    with localcontext() as context:
        context.prec = 32
        if amount != amount.quantize(Decimal("0.00000001")):
            raise ValueError("Balance must fit eight decimal places.")
    return await repository.append(report)


async def read_balance(
    accounts: AccountRepository,
    balances: BalanceRepository,
    *,
    owner_id: UUID,
    account_id: UUID,
    as_of: datetime,
    max_age: timedelta,
    valuation_currency: Currency | None = None,
) -> BalanceView | None:
    _require_timestamp(as_of)
    if max_age < timedelta(0):
        raise ValueError("Balance freshness window cannot be negative.")
    account = await accounts.get(owner_id=owner_id, account_id=account_id)
    if account is None:
        return None
    target = valuation_currency or account.currency
    snapshot = await balances.latest(owner_id=owner_id, account_id=account_id, as_of=as_of)
    if snapshot is None:
        return BalanceView(account.currency, "missing", None, target, None, "missing_balance")

    report = snapshot.report
    status: BalanceStatus = (
        "stale"
        if report.source == PLAID_CACHED_BALANCE_SOURCE or as_of - report.effective_at > max_age
        else "fresh"
    )
    if report.currency == target:
        return BalanceView(report.currency, status, snapshot, target, report.amount, "original")
    quote = snapshot.quote
    if quote is None or quote.quote_currency != target:
        return BalanceView(report.currency, status, snapshot, target, None, "missing_quote")

    with localcontext() as context:
        context.prec = 64
        value = (report.amount * quote.rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN)
    return BalanceView(report.currency, status, snapshot, target, value, "converted")
