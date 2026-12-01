from datetime import UTC, datetime
from decimal import Decimal
from typing import cast
from uuid import UUID

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.modules.transactions.domain.entities import (
    CanonicalTransaction,
    Currency,
    Intent,
    Observation,
    ObservationStatus,
    SourceKey,
    StoredObservation,
    TransactionKind,
)
from paisa360_api.persistence.models import ProviderObservation as SourceRow
from paisa360_api.persistence.models import Transaction as TransactionRow


def _to_domain(row: SourceRow) -> StoredObservation:
    return StoredObservation(
        row.id,
        Observation(
            SourceKey(row.account_id, row.external_id),
            row.effective_date,
            cast(Currency, row.currency),
            row.original_amount,
            cast(ObservationStatus, row.status),
            cast(Intent, row.intent or "activity"),
            SourceKey(row.related_account_id, row.related_external_id)
            if row.related_account_id is not None and row.related_external_id is not None
            else None,
            row.pending_external_id,
        ),
        row.canonical_id,
        row.review_reason,
    )


class SqlReconciliationRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def lock_owner(self, owner_id: UUID) -> None:
        await self._session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:owner_key, 0))"),
            {"owner_key": f"paisa360.reconciliation:{owner_id}"},
        )

    async def _find(self, owner_id: UUID, key: SourceKey) -> SourceRow | None:
        return (
            await self._session.scalars(
                select(SourceRow).where(
                    SourceRow.owner_id == owner_id,
                    SourceRow.account_id == key.account_id,
                    SourceRow.external_id == key.external_id,
                )
            )
        ).one_or_none()

    async def record(self, owner_id: UUID, observation: Observation) -> StoredObservation:
        row = await self._find(owner_id, observation.key)
        if row is None:
            row = SourceRow(
                owner_id=owner_id,
                account_id=observation.key.account_id,
                external_id=observation.key.external_id,
            )
            self._session.add(row)
        else:
            prior = _to_domain(row).source
            if observation == prior and row.intent is not None:
                return _to_domain(row)
            if row.intent is None and observation == prior:
                row.intent = observation.intent
                return _to_domain(row)
            if observation.status == "removed" and observation.currency == prior.currency:
                row.status = "removed"
                row.review_reason = "source_removed" if row.canonical_id is not None else None
                return _to_domain(row)
            if (
                prior.status == "pending"
                and observation.status == "posted"
                and row.canonical_id is None
                and row.review_reason != "source_conflict"
                and prior.currency == observation.currency
                and prior.amount.is_signed() == observation.amount.is_signed()
            ):
                row.previous_pending_amount = prior.amount
                row.previous_pending_date = prior.effective_date
            elif (
                prior.status == "posted"
                and observation.status == "pending"
                and row.previous_pending_amount == observation.amount
                and row.previous_pending_date == observation.effective_date
                and prior.currency == observation.currency
            ):
                return _to_domain(row)
            else:
                row.review_reason = "source_conflict"
                return _to_domain(row)

        row.effective_date = observation.effective_date
        row.currency = observation.currency
        row.original_amount = observation.amount
        row.status = observation.status
        row.intent = observation.intent
        row.related_account_id = observation.related.account_id if observation.related else None
        row.related_external_id = observation.related.external_id if observation.related else None
        row.pending_external_id = observation.pending_external_id
        await self._session.flush()
        return _to_domain(row)

    async def get(self, owner_id: UUID, key: SourceKey) -> StoredObservation | None:
        row = await self._find(owner_id, key)
        return _to_domain(row) if row is not None else None

    async def amend_provider_observation(self, owner_id: UUID, observation: Observation) -> None:
        """Accept a verified provider amendment while preserving reconciled finance records."""
        observation.validate()
        row = await self._find(owner_id, observation.key)
        if row is None:
            await self.record(owner_id, observation)
            return
        if _to_domain(row).source == observation:
            return
        row.effective_date = observation.effective_date
        row.original_amount = observation.amount
        row.observed_at = datetime.now(UTC)
        row.status = observation.status
        row.pending_external_id = observation.pending_external_id
        row.intent = observation.intent
        row.review_reason = "source_modified" if row.canonical_id is not None else None

    async def unresolved(self, owner_id: UUID) -> list[StoredObservation]:
        rows = await self._session.scalars(
            select(SourceRow).where(
                SourceRow.owner_id == owner_id,
                SourceRow.status == "posted",
                SourceRow.intent.is_not(None),
                SourceRow.canonical_id.is_(None),
                SourceRow.review_reason.is_distinct_from("source_conflict"),
            )
        )
        return [_to_domain(row) for row in rows]

    async def posted_claims(self, owner_id: UUID, key: SourceKey) -> list[StoredObservation]:
        rows = await self._session.scalars(
            select(SourceRow).where(
                SourceRow.owner_id == owner_id,
                SourceRow.account_id == key.account_id,
                SourceRow.status == "posted",
                SourceRow.pending_external_id == key.external_id,
            )
        )
        return [_to_domain(row) for row in rows]

    async def _by_id(self, owner_id: UUID, observation_id: UUID) -> SourceRow:
        return (
            await self._session.scalars(
                select(SourceRow).where(
                    SourceRow.owner_id == owner_id, SourceRow.id == observation_id
                )
            )
        ).one()

    async def review(self, owner_id: UUID, observation_id: UUID, reason: str) -> None:
        row = await self._by_id(owner_id, observation_id)
        row.review_reason = reason

    async def link(self, owner_id: UUID, observation_id: UUID, canonical_id: UUID) -> None:
        row = await self._by_id(owner_id, observation_id)
        row.canonical_id = canonical_id
        row.review_reason = None

    async def canonical(self, owner_id: UUID, transaction_id: UUID) -> CanonicalTransaction | None:
        row = await self._session.scalar(
            select(TransactionRow).where(
                TransactionRow.owner_id == owner_id, TransactionRow.id == transaction_id
            )
        )
        if row is None:
            return None
        return CanonicalTransaction(
            row.id, cast(TransactionKind, row.kind), row.amount, row.category_id
        )

    async def refundable_amount(self, owner_id: UUID, original: CanonicalTransaction) -> Decimal:
        remaining = await self._session.scalar(
            select(original.amount + func.coalesce(func.sum(TransactionRow.amount), 0)).where(
                TransactionRow.owner_id == owner_id, TransactionRow.refund_of_id == original.id
            )
        )
        return cast(Decimal, remaining)

    async def create(
        self,
        owner_id: UUID,
        observation: StoredObservation,
        kind: TransactionKind,
        amount: Decimal,
        *,
        destination_id: UUID | None = None,
        refund_of: CanonicalTransaction | None = None,
    ) -> UUID:
        source = observation.source
        row = TransactionRow(
            owner_id=owner_id,
            account_id=source.key.account_id,
            destination_account_id=destination_id,
            observation_id=observation.id,
            refund_of_id=refund_of.id if refund_of else None,
            category_id=refund_of.category_id if refund_of else None,
            effective_date=source.effective_date,
            currency=source.currency,
            amount=amount,
            kind=kind,
        )
        self._session.add(row)
        await self._session.flush()
        return row.id
