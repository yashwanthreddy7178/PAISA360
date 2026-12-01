"""Synthetic PostgreSQL checks for TC-BE-002 and TC-BE-005."""

import asyncio
import os
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID

import httpx
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.engine import make_url

from paisa360_api.dependencies import AuthenticatedOwner, UnitOfWorkDependency, require_owner
from paisa360_api.main import create_app
from paisa360_api.modules.accounts.domain.entities import Account
from paisa360_api.modules.jobs.domain.job import Job
from paisa360_api.modules.ledger.domain.entities import JournalEntry, Posting
from paisa360_api.persistence.database import runtime_engine, session_factory
from paisa360_api.persistence.models import JournalPosting, LedgerAccount, OutboxMessage, User

OWNER = UUID(int=1)
OTHER = UUID(int=2)
LEDGER = UUID(int=11)
COUNTERPART = UUID(int=12)
ACCOUNT = UUID(int=21)
ENTRY = UUID(int=31)
JOB = UUID(int=41)


async def verify() -> None:
    engine = runtime_engine()
    sessions = session_factory(engine)
    try:
        async with engine.begin() as connection:
            await connection.exec_driver_sql(
                "INSERT INTO auth.users (id) VALUES (%s), (%s)", (OWNER, OTHER)
            )
        async with sessions.begin() as session:
            session.add_all([User(id=OWNER), User(id=OTHER)])
            await session.flush()
            session.add_all(
                [
                    LedgerAccount(
                        id=LEDGER, owner_id=OWNER, currency="USD", name="Cash", kind="asset"
                    ),
                    LedgerAccount(
                        id=COUNTERPART, owner_id=OWNER, currency="USD", name="Equity", kind="equity"
                    ),
                ]
            )

        app = create_app()

        async def synthetic_owner() -> UUID:
            return OWNER

        app.dependency_overrides[require_owner] = synthetic_owner

        @app.post("/synthetic")
        async def write_financial_records(
            owner_id: AuthenticatedOwner, uow: UnitOfWorkDependency, fail: bool
        ) -> dict[str, bool]:
            await uow.accounts.save(Account(ACCOUNT, owner_id, "Synthetic checking", "USD"))
            await uow.journals.append(
                JournalEntry(
                    ENTRY,
                    owner_id,
                    date(2026, 1, 1),
                    (
                        Posting(LEDGER, "USD", Decimal("4.25")),
                        Posting(COUNTERPART, "USD", Decimal("-4.25")),
                    ),
                )
            )
            job = Job(JOB, owner_id, "synthetic", ACCOUNT, datetime(2026, 1, 1, tzinfo=UTC))
            await uow.outbox.enqueue(job)
            await uow.outbox.enqueue(job)
            if fail:
                raise HTTPException(status_code=409)
            return {"saved": True}

        @app.get("/synthetic")
        async def inspect_records(
            owner_id: AuthenticatedOwner, uow: UnitOfWorkDependency
        ) -> dict[str, object]:
            account = await uow.accounts.get(owner_id=owner_id, account_id=ACCOUNT)
            page = await uow.accounts.fetch_page(
                owner_id=owner_id, currency="USD", sort="-id", after=UUID(int=22), limit=1
            )
            journal = await uow.journals.get(owner_id=owner_id, entry_id=ENTRY)
            return {
                "account": str(account.id) if account else None,
                "page": [str(item.id) for item in page],
                "amounts": [str(posting.amount) for posting in journal.postings] if journal else [],
            }

        @app.put("/synthetic")
        async def attempt_owner_change(
            owner_id: AuthenticatedOwner, uow: UnitOfWorkDependency
        ) -> None:
            try:
                await uow.accounts.save(Account(ACCOUNT, owner_id, "Synthetic replacement", "USD"))
            except ValueError:
                raise HTTPException(status_code=409) from None

        empty: dict[str, object] = {"account": None, "page": [], "amounts": []}
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test"
            ) as client,
        ):
            assert (await client.post("/synthetic", params={"fail": "true"})).status_code == 409
            assert (await client.get("/synthetic")).json() == empty
            async with sessions() as session:
                assert await session.scalar(select(func.count()).select_from(JournalPosting)) == 0
                assert await session.scalar(select(func.count()).select_from(OutboxMessage)) == 0

            assert (await client.post("/synthetic", params={"fail": "false"})).status_code == 200
            assert (await client.get("/synthetic")).json() == {
                "account": str(ACCOUNT),
                "page": [str(ACCOUNT)],
                "amounts": ["4.25000000", "-4.25000000"],
            }
            async with sessions() as session:
                assert await session.scalar(select(func.count()).select_from(OutboxMessage)) == 1
            print("PASS TC-BE-005 shared transaction rollback, commit and outbox idempotency")

            async def synthetic_other() -> UUID:
                return OTHER

            app.dependency_overrides[require_owner] = synthetic_other
            assert (await client.get("/synthetic")).json() == empty
            assert (await client.put("/synthetic")).status_code == 409
            app.dependency_overrides[require_owner] = synthetic_owner
            assert (await client.get("/synthetic")).json()["account"] == str(ACCOUNT)
            print("PASS TC-BE-002 owner-scoped account and journal reads, pagination and writes")
    finally:
        await engine.dispose()


if __name__ == "__main__":
    target = os.environ["MIGRATION_DATABASE_URL"]
    if make_url(target).database != "paisa360_migration_test":
        raise ValueError("Use the disposable paisa360_migration_test database.")
    os.environ["DATABASE_URL"] = target
    asyncio.run(verify(), loop_factory=asyncio.SelectorEventLoop)
