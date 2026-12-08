from dataclasses import dataclass
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Literal
from uuid import UUID

from paisa360_api.modules.accounts.domain.entities import Currency

type BalanceStatus = Literal["fresh", "stale", "missing"]
type ValuationStatus = Literal["original", "converted", "missing_quote", "missing_balance"]
PLAID_CACHED_BALANCE_SOURCE = "plaid_cached"
# A reported balance older than this is stale.
BALANCE_MAX_AGE = timedelta(days=2)


def reported_status(source: str, effective_at: datetime, as_of: datetime) -> BalanceStatus:
    """A provider's cached balance, or one older than BALANCE_MAX_AGE, is stale."""
    if source == PLAID_CACHED_BALANCE_SOURCE or as_of - effective_at > BALANCE_MAX_AGE:
        return "stale"
    return "fresh"


@dataclass(frozen=True)
class BalanceReport:
    owner_id: UUID
    account_id: UUID
    currency: Currency
    amount: Decimal
    effective_at: datetime
    observed_at: datetime
    source: str
    fx_rate_id: UUID | None = None


@dataclass(frozen=True)
class BalanceQuote:
    id: UUID
    base_currency: Currency
    quote_currency: Currency
    rate: Decimal
    source: str
    effective_at: datetime


@dataclass(frozen=True)
class BalanceSnapshot:
    id: UUID
    report: BalanceReport
    quote: BalanceQuote | None


@dataclass(frozen=True)
class BalanceView:
    original_currency: Currency
    status: BalanceStatus
    snapshot: BalanceSnapshot | None
    valuation_currency: Currency
    valued_amount: Decimal | None
    valuation_status: ValuationStatus
