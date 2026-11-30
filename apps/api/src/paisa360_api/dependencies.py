from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, HTTPException, Request

from paisa360_api.modules.accounts.application.ports import AccountRepository, BankProvider
from paisa360_api.modules.ledger.application.ports import JournalRepository
from paisa360_api.ports import UnitOfWork, UnitOfWorkFactory


@dataclass(frozen=True)
class ApiDependencies:
    unit_of_work_factory: UnitOfWorkFactory | None = None
    bank_provider: BankProvider | None = None


async def get_unit_of_work(request: Request) -> AsyncIterator[UnitOfWork]:
    dependencies: ApiDependencies = request.app.state.dependencies
    if dependencies.unit_of_work_factory is None:
        raise HTTPException(status_code=503)

    async with dependencies.unit_of_work_factory() as unit_of_work:
        try:
            yield unit_of_work
            await unit_of_work.commit()
        except BaseException:
            await unit_of_work.rollback()
            raise


UnitOfWorkDependency = Annotated[UnitOfWork, Depends(get_unit_of_work, scope="function")]


async def get_account_repository(unit_of_work: UnitOfWorkDependency) -> AccountRepository:
    return unit_of_work.accounts


async def get_journal_repository(unit_of_work: UnitOfWorkDependency) -> JournalRepository:
    return unit_of_work.journals


async def get_bank_provider(request: Request) -> BankProvider:
    dependencies: ApiDependencies = request.app.state.dependencies
    if dependencies.bank_provider is None:
        raise HTTPException(status_code=503)
    return dependencies.bank_provider
