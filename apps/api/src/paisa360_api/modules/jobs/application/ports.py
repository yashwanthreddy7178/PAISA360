from collections.abc import Callable, Sequence
from contextlib import AbstractContextManager
from datetime import datetime
from typing import Protocol
from uuid import UUID

from paisa360_api.modules.jobs.domain.job import Job


class OutboxWriter(Protocol):
    async def enqueue(self, job: Job) -> None:
        """Stage a job in the caller's transaction. Reusing its ID must not enqueue it twice."""
        ...


class JobTransaction[HandlerContext](Protocol):
    @property
    def resources(self) -> HandlerContext:
        """Handler resources bound to this transaction."""
        ...

    def lock(self, job_id: UUID) -> Job | None:
        """Read the job under a transaction-scoped exclusive lock."""
        ...

    def save(self, job: Job) -> None:
        """Update the locked row and release its relay lease."""
        ...

    def savepoint(self) -> AbstractContextManager[None]:
        """Roll back handler writes on error without releasing the job lock."""
        ...

    def lease_due(self, now: datetime, until: datetime, limit: int) -> Sequence[UUID]:
        """Atomically lease due pending rows, excluding any active leases."""
        ...


type JobTransactions[Resources] = Callable[[], AbstractContextManager[JobTransaction[Resources]]]
