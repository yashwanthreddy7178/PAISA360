"""Redeem a Plaid public token and commit the initial sync intent."""

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from hashlib import sha256
from uuid import UUID, uuid4

from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from starlette.concurrency import run_in_threadpool

from paisa360_api.modules.jobs.domain.job import PLAID_INITIAL_SYNC, Job
from paisa360_api.modules.jobs.infrastructure.outbox import SqlOutboxWriter
from paisa360_api.modules.plaid.credentials import PlaidCredentialStore
from paisa360_api.modules.plaid.token_crypto import PlaidTokenCipher
from paisa360_api.persistence.models import Institution, ProviderConnection


class PlaidExchangeConflict(ValueError):
    pass


class PlaidItemExists(ValueError):
    """The owner already has an active connection to this bank (PFA1-135).

    Exchanging the public token is what creates the Item's access token, and on Plaid's Trial
    plan every access token uses one of a fixed number of Items, even after it's removed. So
    the check comes first, and a likely duplicate is never exchanged.
    """


@dataclass(frozen=True)
class PlaidItem:
    item_id: str
    access_token: str = field(repr=False)
    institution_id: str
    institution_name: str
    consent_expires_at: datetime | None = None


class PlaidExchange:
    def __init__(
        self,
        sessions: async_sessionmaker[AsyncSession],
        redeem: Callable[[str], PlaidItem],
        cipher: PlaidTokenCipher,
        *,
        environment: str,
    ) -> None:
        self._sessions = sessions
        self._redeem = redeem
        self._cipher = cipher
        # The Plaid environment, "sandbox" or "production". Connections are stored under the
        # environment that created them, and each environment sees only its own.
        self._environment = environment

    async def exchange(
        self,
        owner_id: UUID,
        public_token: str,
        *,
        bank_id: str | None = None,
        link_again: bool = False,
    ) -> UUID:
        """Store a new connection. `bank_id` is Plaid's institution ID, from Link, for the
        duplicate check; `link_again` skips that check."""
        digest = sha256(public_token.encode()).digest()
        async with self._sessions.begin() as session:
            # Serialize redemption of this one-use provider token across API processes.
            await session.execute(
                text("SELECT pg_advisory_xact_lock(:token_lock)"),
                {"token_lock": int.from_bytes(digest[:8], signed=True)},
            )
            query = select(ProviderConnection).where(
                ProviderConnection.plaid_public_token_digest == digest.hex()
            )
            existing = (await session.scalars(query)).one_or_none()
            if existing is not None:
                if existing.owner_id != owner_id or existing.disconnected_at is not None:
                    raise PlaidExchangeConflict("Plaid exchange is unavailable.")
                return existing.id

            if bank_id is not None and not link_again:
                await self._refuse_duplicate(session, owner_id, bank_id)
            item = await run_in_threadpool(self._redeem, public_token)
            institution = insert(Institution).values(
                provider="plaid", external_id=item.institution_id, name=item.institution_name
            )
            institution_id = (
                await session.scalars(
                    institution.on_conflict_do_update(
                        index_elements=[Institution.provider, Institution.external_id],
                        set_={"name": institution.excluded.name},
                    ).returning(Institution.id)
                )
            ).one()
            connection_id = uuid4()
            connection = insert(ProviderConnection).values(
                id=connection_id,
                owner_id=owner_id,
                institution_id=institution_id,
                provider="plaid",
                provider_environment=self._environment,
                external_id=item.item_id,
                plaid_public_token_digest=digest.hex(),
                plaid_consent_expires_at=item.consent_expires_at,
            )
            inserted = (
                await session.scalars(
                    connection.on_conflict_do_nothing(
                        constraint="provider_connections_source_key"
                    ).returning(ProviderConnection.id)
                )
            ).one_or_none()
            if inserted is None:
                raise PlaidExchangeConflict("Plaid exchange is unavailable.")
            await PlaidCredentialStore(session, self._cipher).write(
                owner_id, connection_id, item.access_token
            )
            await SqlOutboxWriter(session).enqueue(
                Job(connection_id, owner_id, PLAID_INITIAL_SYNC, connection_id, datetime.now(UTC))
            )
            return connection_id

    async def _refuse_duplicate(self, session: AsyncSession, owner_id: UUID, bank_id: str) -> None:
        """Raise when the owner already has an active connection to this bank."""
        existing = await session.scalar(
            select(ProviderConnection.id)
            .join(Institution, Institution.id == ProviderConnection.institution_id)
            .where(
                ProviderConnection.owner_id == owner_id,
                ProviderConnection.provider == "plaid",
                ProviderConnection.provider_environment == self._environment,
                ProviderConnection.disconnected_at.is_(None),
                Institution.provider == "plaid",
                Institution.external_id == bank_id,
            )
            .limit(1)
        )
        if existing is not None:
            raise PlaidItemExists
