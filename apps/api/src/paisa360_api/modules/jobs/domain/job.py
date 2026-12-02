from dataclasses import dataclass
from datetime import datetime
from typing import Literal
from uuid import UUID

PLAID_INITIAL_SYNC = "plaid.initial_sync"
PLAID_TRANSACTION_SYNC = "plaid.transaction_sync"

type JobStatus = Literal["pending", "succeeded", "dead_letter"]
type FailureCode = Literal["HANDLER_FAILED", "UNKNOWN_JOB_KIND"]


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
