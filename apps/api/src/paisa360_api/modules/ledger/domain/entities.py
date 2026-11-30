from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Literal
from uuid import UUID


@dataclass(frozen=True)
class Posting:
    account_id: UUID
    currency: Literal["USD", "INR"]
    amount: Decimal


@dataclass(frozen=True)
class JournalEntry:
    id: UUID
    owner_id: UUID
    effective_date: date
    postings: tuple[Posting, ...]
