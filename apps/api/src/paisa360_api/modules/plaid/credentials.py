"""Store and rotate Plaid credentials within a caller-owned transaction."""

import argparse
import asyncio
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.modules.plaid.token_crypto import PlaidTokenCipher
from paisa360_api.persistence.database import runtime_engine, session_factory
from paisa360_api.persistence.models import ProviderConnection


class PlaidCredentialStore:
    def __init__(self, session: AsyncSession, cipher: PlaidTokenCipher) -> None:
        self._session = session
        self._cipher = cipher

    async def _connection(
        self, owner_id: UUID, connection_id: UUID, *, lock: bool = False
    ) -> ProviderConnection | None:
        query = select(ProviderConnection).where(
            ProviderConnection.owner_id == owner_id,
            ProviderConnection.id == connection_id,
            ProviderConnection.provider == "plaid",
            ProviderConnection.disconnected_at.is_(None),
        )
        if lock:
            query = query.with_for_update().execution_options(populate_existing=True)
        return (await self._session.scalars(query)).one_or_none()

    async def write(self, owner_id: UUID, connection_id: UUID, token: str) -> None:
        connection = await self._connection(owner_id, connection_id, lock=True)
        if connection is None:
            raise LookupError("Active Plaid connection is unavailable.")
        connection.plaid_token_ciphertext = self._cipher.encrypt(
            token, owner_id=owner_id, connection_id=connection_id
        )

    async def read(self, owner_id: UUID, connection_id: UUID) -> str | None:
        connection = await self._connection(owner_id, connection_id)
        if connection is None or connection.plaid_token_ciphertext is None:
            return None
        return self._cipher.decrypt(
            connection.plaid_token_ciphertext, owner_id=owner_id, connection_id=connection_id
        )

    async def rotate(self, owner_id: UUID, connection_id: UUID) -> bool:
        connection = await self._connection(owner_id, connection_id, lock=True)
        if connection is None or connection.plaid_token_ciphertext is None:
            raise LookupError("Active Plaid credential is unavailable.")
        previous = connection.plaid_token_ciphertext
        rotated = self._cipher.rotate(previous, owner_id=owner_id, connection_id=connection_id)
        connection.plaid_token_ciphertext = rotated
        return rotated != previous


async def rotate_credential(owner_id: UUID, connection_id: UUID) -> bool:
    cipher = PlaidTokenCipher.from_env()
    engine = runtime_engine()
    try:
        sessions = session_factory(engine)
        async with sessions.begin() as session:
            return await PlaidCredentialStore(session, cipher).rotate(owner_id, connection_id)
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description="Rotate one stored Plaid access token.")
    parser.add_argument("--owner", required=True, type=UUID)
    parser.add_argument("--connection", required=True, type=UUID)
    args = parser.parse_args()
    try:
        changed = asyncio.run(
            rotate_credential(args.owner, args.connection), loop_factory=asyncio.SelectorEventLoop
        )
    except ValueError, LookupError, SQLAlchemyError:
        parser.exit(1, "Plaid credential rotation failed. Check key and database configuration.\n")
    print(
        "Plaid credential rotated." if changed else "Plaid credential already uses the active key."
    )


if __name__ == "__main__":
    main()
