from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal, Protocol
from uuid import UUID

PLAID_INITIAL_SYNC = "plaid.initial_sync"
PLAID_TRANSACTION_SYNC = "plaid.transaction_sync"

# A job that fails this many times moves to dead_letter.
MAX_ATTEMPTS = 4

type JobStatus = Literal["pending", "succeeded", "dead_letter"]
type FailureCode = Literal["HANDLER_FAILED"]


def retry_delay(attempts: int) -> timedelta:
    """Wait 30, 60, 120, then 240 seconds before the next attempt."""
    return timedelta(seconds=30 * 2 ** min(attempts - 1, MAX_ATTEMPTS - 1))


@dataclass(frozen=True)
class Job:
    id: UUID
    owner_id: UUID
    kind: str
    resource_id: UUID
    available_at: datetime
    attempts: int = 0
    status: JobStatus = "pending"
    failure_code: FailureCode | None = None


class OutboxWriter(Protocol):
    async def enqueue(self, job: Job) -> None:
        """Stage a job in the caller's transaction. Reusing its ID must not enqueue it twice."""
        ...
