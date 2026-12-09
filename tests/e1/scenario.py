"""Run the real API exchange and account import against one disposable database."""

import asyncio
import os
import sys
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID, uuid4

import httpx
from sqlalchemy import select

from paisa360_api.dependencies import require_owner
from paisa360_api.main import create_app
from paisa360_api.modules.jobs.domain.job import PLAID_INITIAL_SYNC
from paisa360_api.modules.plaid.exchange import PlaidExchange, PlaidItem
from paisa360_api.modules.plaid.initial_sync import PlaidAccount, PlaidInitialSync
from paisa360_api.modules.plaid.token_crypto import PlaidTokenCipher
from paisa360_api.persistence.database import runtime_engine, session_factory
from paisa360_api.persistence.models import Account, OutboxMessage, User


async def main() -> None:
    engine = runtime_engine()
    sessions = session_factory(engine)
    cipher = PlaidTokenCipher.from_env()
    owner = UUID(os.environ["E1_OWNER"])
    item = f"e1-{owner}"
    try:
        if sys.argv[1] == "exchange":
            async with engine.begin() as connection:
                await connection.exec_driver_sql("INSERT INTO auth.users VALUES (%s)", (owner,))
            async with sessions.begin() as session:
                session.add(User(id=owner))
            app = create_app()
            app.dependency_overrides[require_owner] = lambda: owner
            app.state.plaid_exchange = PlaidExchange(
                sessions,
                lambda _: PlaidItem(item, item, item, "Synthetic E1 bank"),
                cipher,
                environment="sandbox",
            )
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://e1"
            ) as client:
                response = await client.post(
                    "/api/v1/plaid/exchange-public-token", json={"public_token": str(uuid4())}
                )
                response.raise_for_status()
            async with sessions() as session:
                pending = select(OutboxMessage.id).where(
                    OutboxMessage.kind == PLAID_INITIAL_SYNC,
                    OutboxMessage.payload["status"].astext == "pending",
                )
                job_id = (await session.scalars(pending)).one()
                assert str(job_id) == response.json()["connection_id"]
                print(job_id)
        elif sys.argv[1] == "consume":

            def fetch(token: str) -> list[PlaidAccount]:
                assert token == item
                return [PlaidAccount(item, "E1 checking", "USD", Decimal("12.34"), None)]

            worker = PlaidInitialSync(sessions, fetch, cipher, environment="sandbox")
            claimed = await worker.run_next(datetime.now(UTC), job_id=UUID(sys.argv[2]))
            print("processed" if claimed else "duplicate")
        elif sys.argv[1] == "verify":
            async with sessions() as session:
                job = await session.get(OutboxMessage, UUID(sys.argv[2]))
                assert job and job.payload["status"] == "succeeded" and job.payload["attempts"] == 1
                account = (await session.scalars(select(Account))).one()
                assert account.owner_id == owner and account.external_id == item
        else:
            raise ValueError("Unknown E1 check")
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
