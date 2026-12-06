from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.modules.jobs.domain.job import Job
from paisa360_api.persistence.models import OutboxMessage


class SqlOutboxWriter:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def enqueue(self, job: Job) -> None:
        statement = insert(OutboxMessage).values(
            id=job.id,
            owner_id=job.owner_id,
            kind=job.kind,
            idempotency_key=str(job.id),
            available_at=job.available_at,
            payload={
                "resource_id": str(job.resource_id),
                "attempts": job.attempts,
                "status": job.status,
                "failure_code": job.failure_code,
            },
        )
        # A repeated job collides on all three unique keys: id, (owner_id, id) and
        # (owner_id, idempotency_key). Name no conflict target, so PostgreSQL skips a
        # conflict on any of them. With a target, a concurrent duplicate can reach another
        # key first, and PostgreSQL raises a unique violation for it.
        await self._session.execute(statement.on_conflict_do_nothing())
