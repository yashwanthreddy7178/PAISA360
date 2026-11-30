from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from typing import Protocol

from paisa360_api.modules.accounts.application.ports import AccountRepository
from paisa360_api.modules.jobs.application.ports import OutboxWriter
from paisa360_api.modules.ledger.application.ports import JournalRepository


class UnitOfWork(Protocol):
    @property
    def accounts(self) -> AccountRepository: ...

    @property
    def journals(self) -> JournalRepository: ...

    @property
    def outbox(self) -> OutboxWriter: ...

    async def commit(self) -> None: ...

    async def rollback(self) -> None: ...


# Enter one transaction and bind both repositories to it. Exit releases its resources.
type UnitOfWorkFactory = Callable[[], AbstractAsyncContextManager[UnitOfWork]]
