"""Owner-scoped Plaid connection lifecycle."""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID, uuid4

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from starlette.concurrency import run_in_threadpool

from paisa360_api.modules.jobs.domain.job import PLAID_TRANSACTION_SYNC, Job
from paisa360_api.modules.jobs.infrastructure.outbox import SqlOutboxWriter
from paisa360_api.modules.plaid.credentials import PlaidCredentialStore
from paisa360_api.modules.plaid.token_crypto import PlaidTokenCipher
from paisa360_api.persistence.models import Consent, Institution, ProviderConnection

type ConnectionStatus = Literal["connected", "repair_required", "disconnected"]


class PlaidConnectionUnavailable(LookupError):
    pass


class PlaidRepairIncomplete(ValueError):
    pass


@dataclass(frozen=True)
class PlaidConnectionSummary:
    connection_id: UUID
    institution: str
    status: ConnectionStatus
    consent_expires_at: datetime | None


def connection_status(connection: ProviderConnection, now: datetime) -> ConnectionStatus:
    """A disconnect wins. Otherwise a flagged repair or an expired consent needs repair."""
    expiry = connection.plaid_consent_expires_at
    if connection.disconnected_at is not None:
        return "disconnected"
    if connection.plaid_repair_required or (expiry is not None and expiry <= now):
        return "repair_required"
    return "connected"


class PlaidConnections:
    def __init__(
        self,
        sessions: async_sessionmaker[AsyncSession],
        cipher: PlaidTokenCipher,
        *,
        environment: str,
    ) -> None:
        self._sessions = sessions
        self._cipher = cipher
        # The Plaid environment, "sandbox" or "production". Connections are stored under the
        # environment that created them, and each environment sees only its own.
        self._environment = environment

    async def list(self, owner_id: UUID) -> list[PlaidConnectionSummary]:
        async with self._sessions() as session:
            rows = await session.execute(
                select(ProviderConnection, Institution.name)
                .join(Institution, Institution.id == ProviderConnection.institution_id)
                .where(
                    ProviderConnection.owner_id == owner_id,
                    ProviderConnection.provider == "plaid",
                    ProviderConnection.provider_environment == self._environment,
                )
                .order_by(Institution.name, ProviderConnection.id)
            )
            now = datetime.now(UTC)
            summaries = []
            for connection, name in rows:
                summaries.append(
                    PlaidConnectionSummary(
                        connection.id,
                        name,
                        connection_status(connection, now),
                        connection.plaid_consent_expires_at,
                    )
                )
            return summaries

    async def _lock(
        self, session: AsyncSession, owner_id: UUID, connection_id: UUID
    ) -> ProviderConnection:
        connection = (
            await session.scalars(
                select(ProviderConnection)
                .where(
                    ProviderConnection.owner_id == owner_id,
                    ProviderConnection.id == connection_id,
                    ProviderConnection.provider == "plaid",
                    ProviderConnection.provider_environment == self._environment,
                )
                .with_for_update()
            )
        ).one_or_none()
        if connection is None:
            raise PlaidConnectionUnavailable
        return connection

    async def _active_token(
        self, session: AsyncSession, owner_id: UUID, connection_id: UUID
    ) -> str:
        token = await PlaidCredentialStore(session, self._cipher).read(owner_id, connection_id)
        if token is None:
            raise PlaidConnectionUnavailable
        return token

    async def repair_token[T](
        self, owner_id: UUID, connection_id: UUID, create: Callable[[UUID, str], T]
    ) -> T:
        async with self._sessions.begin() as session:
            await self._lock(session, owner_id, connection_id)
            token = await self._active_token(session, owner_id, connection_id)
            return await run_in_threadpool(create, owner_id, token)

    async def complete_repair(
        self,
        owner_id: UUID,
        connection_id: UUID,
        check: Callable[[str], tuple[bool, datetime | None]],
    ) -> None:
        async with self._sessions.begin() as session:
            connection = await self._lock(session, owner_id, connection_id)
            token = await self._active_token(session, owner_id, connection_id)
            healthy, expiry = await run_in_threadpool(check, token)
            now = datetime.now(UTC)
            if not healthy or (expiry is not None and expiry <= now):
                raise PlaidRepairIncomplete
            connection.plaid_repair_required = False
            connection.plaid_consent_expires_at = expiry
            connection.plaid_repair_checked_at = now
            await SqlOutboxWriter(session).enqueue(
                Job(uuid4(), owner_id, PLAID_TRANSACTION_SYNC, connection_id, now)
            )

    async def disconnect(
        self, owner_id: UUID, connection_id: UUID, remove: Callable[[str], None]
    ) -> None:
        async with self._sessions.begin() as session:
            connection = await self._lock(session, owner_id, connection_id)
            if connection.disconnected_at is not None:
                return
            token = await self._active_token(session, owner_id, connection_id)
            await run_in_threadpool(remove, token)
            now = datetime.now(UTC)
            connection.disconnected_at = now
            connection.plaid_token_ciphertext = None
            connection.credential_ref = None
            await session.execute(
                update(Consent)
                .where(
                    Consent.owner_id == owner_id,
                    Consent.connection_id == connection_id,
                    Consent.effective_from < now,
                    or_(Consent.effective_to.is_(None), Consent.effective_to > now),
                )
                .values(effective_to=now)
            )
