from dataclasses import dataclass
from datetime import date
from decimal import Decimal, localcontext
from typing import Literal
from uuid import UUID

type Currency = Literal["USD", "INR"]
type ObservationStatus = Literal["pending", "posted", "removed"]
type Intent = Literal["activity", "transfer", "refund"]
type TransactionKind = Literal["expense", "income", "transfer"]


@dataclass(frozen=True)
class SourceKey:
    account_id: UUID
    external_id: str


@dataclass(frozen=True)
class Observation:
    key: SourceKey
    effective_date: date
    currency: Currency
    amount: Decimal
    status: ObservationStatus
    intent: Intent = "activity"
    related: SourceKey | None = None
    pending_external_id: str | None = None

    def validate(self) -> None:
        if not self.amount.is_finite() or not 0 < self.amount.copy_abs() < Decimal(
            10000000000000000
        ):
            raise ValueError("Observation amount must be finite, nonzero and fit the ledger.")
        with localcontext() as context:
            context.prec = 32
            if self.amount != self.amount.quantize(Decimal("0.00000001")):
                raise ValueError("Observation amount must fit eight decimal places.")
        if not self.key.external_id.strip() or (
            self.related is not None and not self.related.external_id.strip()
        ):
            raise ValueError("Provider reference IDs must be nonempty.")
        if self.pending_external_id is not None and (
            not self.pending_external_id.strip()
            or self.pending_external_id == self.key.external_id
            or self.status != "posted"
        ):
            raise ValueError("A pending reference must identify a different observation.")
        if self.related == self.key:
            raise ValueError("An observation cannot reference itself.")


@dataclass(frozen=True)
class StoredObservation:
    id: UUID
    source: Observation
    canonical_id: UUID | None
    review_reason: str | None


@dataclass(frozen=True)
class CanonicalTransaction:
    id: UUID
    kind: TransactionKind
    amount: Decimal
    category_id: UUID | None


@dataclass(frozen=True)
class ReconciliationResult:
    observation_id: UUID
    canonical_id: UUID | None
    review_reason: str | None
