from decimal import Decimal
from typing import Protocol
from uuid import UUID

from paisa360_api.modules.transactions.domain.entities import (
    CanonicalTransaction,
    Observation,
    SourceKey,
    StoredObservation,
    TransactionKind,
)


class ReconciliationRepository(Protocol):
    async def lock_owner(self, owner_id: UUID) -> None: ...

    async def record(self, owner_id: UUID, observation: Observation) -> StoredObservation: ...

    async def get(self, owner_id: UUID, key: SourceKey) -> StoredObservation | None: ...

    async def unresolved(self, owner_id: UUID) -> list[StoredObservation]: ...

    async def posted_claims(self, owner_id: UUID, key: SourceKey) -> list[StoredObservation]: ...

    async def review(self, owner_id: UUID, observation_id: UUID, reason: str) -> None: ...

    async def link(self, owner_id: UUID, observation_id: UUID, canonical_id: UUID) -> None: ...

    async def canonical(
        self, owner_id: UUID, transaction_id: UUID
    ) -> CanonicalTransaction | None: ...

    async def refundable_amount(
        self, owner_id: UUID, original: CanonicalTransaction
    ) -> Decimal: ...

    async def create(
        self,
        owner_id: UUID,
        observation: StoredObservation,
        kind: TransactionKind,
        amount: Decimal,
        *,
        destination_id: UUID | None = None,
        refund_of: CanonicalTransaction | None = None,
    ) -> UUID: ...
