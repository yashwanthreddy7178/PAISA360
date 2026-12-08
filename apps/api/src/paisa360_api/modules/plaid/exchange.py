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
    ) -> None:
        self._sessions = sessions
        self._redeem = redeem
        self._cipher = cipher

    async def exchange(self, owner_id: UUID, public_token: str) -> UUID:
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
                provider_environment="sandbox",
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
