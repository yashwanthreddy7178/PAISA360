from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from typing import Annotated, Literal
from uuid import UUID

from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from paisa360_api.modules.accounts.application.ports import AccountRepository, BankProvider
from paisa360_api.modules.ledger.application.ports import JournalRepository
from paisa360_api.unit_of_work import UnitOfWork, UnitOfWorkFactory

type OwnerResolver = Callable[[Request], Awaitable[UUID | None]]
type ExportReader = Callable[[UUID], Awaitable[dict[str, list[dict[str, object]]]]]
type FinancialRecord = Literal["imports", "provider_connections"]
type FinancialRecordReader = Callable[
    [FinancialRecord, UUID, UUID], Awaitable[dict[str, object] | None]
]


@dataclass(frozen=True)
class ApiDependencies:
    unit_of_work_factory: UnitOfWorkFactory | None = None
    bank_provider: BankProvider | None = None
    resolve_owner: OwnerResolver | None = None
    check_database: Callable[[], Awaitable[bool]] | None = None
    read_export: ExportReader | None = None
    read_financial_record: FinancialRecordReader | None = None
    financial_sessions: async_sessionmaker[AsyncSession] | None = None


async def require_owner(request: Request) -> UUID:
    """Get the owner from a verified server-side session."""
    dependencies: ApiDependencies = request.app.state.dependencies
    if dependencies.resolve_owner is not None:
        owner = await dependencies.resolve_owner(request)
        if owner is not None:
            return owner
    raise HTTPException(status_code=401)


AuthenticatedOwner = Annotated[UUID, Depends(require_owner)]


async def get_financial_session(
    request: Request, response: Response
) -> AsyncIterator[AsyncSession]:
    dependencies: ApiDependencies = request.app.state.dependencies
    if dependencies.financial_sessions is None:
        raise HTTPException(status_code=503)
    response.headers["Cache-Control"] = "private, no-store"
    async with dependencies.financial_sessions.begin() as session:
        yield session


# Function scope commits the transaction before FastAPI sends the response.
FinancialSession = Annotated[
    AsyncSession,
    Depends(get_financial_session, scope="function"),  # NOSONAR
]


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


# FastAPI supports function scope and uses it to finish the transaction before sending the response.
UnitOfWorkDependency = Annotated[UnitOfWork, Depends(get_unit_of_work, scope="function")]  # NOSONAR


async def get_account_repository(unit_of_work: UnitOfWorkDependency) -> AccountRepository:
    return unit_of_work.accounts


async def get_journal_repository(unit_of_work: UnitOfWorkDependency) -> JournalRepository:
    return unit_of_work.journals


async def get_bank_provider(request: Request) -> BankProvider:
    dependencies: ApiDependencies = request.app.state.dependencies
    if dependencies.bank_provider is None:
        raise HTTPException(status_code=503)
    return dependencies.bank_provider
