from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from paisa360_api.modules.accounts.infrastructure.balances import SqlBalanceRepository
from paisa360_api.modules.accounts.infrastructure.repository import SqlAccountRepository
from paisa360_api.modules.jobs.infrastructure.outbox import SqlOutboxWriter
from paisa360_api.modules.ledger.infrastructure.repository import SqlJournalRepository
from paisa360_api.modules.transactions.infrastructure.repository import SqlReconciliationRepository
from paisa360_api.unit_of_work import UnitOfWork, UnitOfWorkFactory


class SqlUnitOfWork:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session
        self.accounts = SqlAccountRepository(session)
        self.balances = SqlBalanceRepository(session)
        self.journals = SqlJournalRepository(session)
        self.outbox = SqlOutboxWriter(session)
        self.reconciliation = SqlReconciliationRepository(session)

    async def commit(self) -> None:
        await self._session.commit()

    async def rollback(self) -> None:
        await self._session.rollback()


def unit_of_work_factory(sessions: async_sessionmaker[AsyncSession]) -> UnitOfWorkFactory:
    @asynccontextmanager
    async def open_unit_of_work() -> AsyncIterator[UnitOfWork]:
        async with sessions() as session:
            await session.begin()
            yield SqlUnitOfWork(session)

    return open_unit_of_work
