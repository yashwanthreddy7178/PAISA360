from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

type Currency = Literal["USD", "INR"]


@dataclass(frozen=True)
class Posting:
    account_id: UUID
    currency: Currency
    amount: Decimal


@dataclass(frozen=True)
class JournalEntry:
    id: UUID
    owner_id: UUID
    effective_date: date
    postings: tuple[Posting, ...]
    reverses_entry_id: UUID | None = None
    replaces_entry_id: UUID | None = None
    fx_rate_id: UUID | None = None
    transaction_id: UUID | None = None


@dataclass(frozen=True)
class LedgerAccount:
    id: UUID
    currency: Currency
    kind: str


@dataclass(frozen=True)
class FxQuote:
    id: UUID
    base_currency: Currency
    quote_currency: Currency
    effective_at: datetime
    rate: Decimal
