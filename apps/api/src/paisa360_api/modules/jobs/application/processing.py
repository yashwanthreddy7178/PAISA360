from collections.abc import Callable, Mapping
from dataclasses import replace
from datetime import datetime, timedelta
from uuid import UUID

from paisa360_api.modules.jobs.application.ports import JobTransactions
from paisa360_api.modules.jobs.domain.job import Job

MAX_ATTEMPTS = 4
DELIVERY_LEASE = timedelta(minutes=5)


def retry_delay(attempts: int) -> timedelta:
    return timedelta(seconds=30 * 2 ** min(attempts - 1, MAX_ATTEMPTS - 1))


class HandlerFailed(Exception):
    """A handler raised before its database writes could commit."""


class JobProcessor[Resources]:
    def __init__(
        self,
        transactions: JobTransactions[Resources],
        handlers: Mapping[str, Callable[[Job, Resources], None]],
    ) -> None:
        self.transactions = transactions
        self.handlers = handlers

    def run(self, job_id: UUID, now: datetime) -> None:
        with self.transactions() as transaction:
            job = transaction.lock(job_id)
            if job is None or job.status != "pending" or job.available_at > now:
                return

            handler = self.handlers.get(job.kind)
            if handler is None:
                transaction.save(
                    replace(job, status="dead_letter", failure_code="UNKNOWN_JOB_KIND")
                )
                return

            attempts = job.attempts + 1
            try:
                with transaction.savepoint():
                    resources = transaction.resources
                    try:
                        handler(job, resources)
                    except Exception:  # noqa: BLE001 - isolate failures at the job boundary
                        raise HandlerFailed() from None
            except HandlerFailed:
                delay = retry_delay(attempts)
                transaction.save(
                    replace(
                        job,
                        attempts=attempts,
                        status="dead_letter" if attempts >= MAX_ATTEMPTS else "pending",
                        failure_code="HANDLER_FAILED",
                        available_at=now + delay,
                    )
                )
            else:
                transaction.save(
                    replace(job, attempts=attempts, status="succeeded", failure_code=None)
                )

    def recover(self, job_id: UUID, now: datetime) -> bool:
        with self.transactions() as transaction:
            job = transaction.lock(job_id)
            if job is None or job.status != "dead_letter":
                return False
            transaction.save(
                replace(job, status="pending", attempts=0, failure_code=None, available_at=now)
            )
            return True

    def relay(self, publish: Callable[[UUID], None], now: datetime) -> int:
        with self.transactions() as transaction:
            leases = tuple(transaction.lease_due(now, now + DELIVERY_LEASE, 100))
        for job_id in leases:
            publish(job_id)
        return len(leases)
