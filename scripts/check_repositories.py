"""Synthetic PostgreSQL checks for TC-BE-002 and TC-BE-005."""

import asyncio
import os
from contextlib import AsyncExitStack
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from secrets import token_hex, token_urlsafe
from unittest.mock import Mock, patch
from uuid import UUID

import httpx
from check_migrations import runtime_url
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.engine import make_url
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.pool import NullPool

from paisa360_api.dependencies import AuthenticatedOwner, UnitOfWorkDependency, require_owner
from paisa360_api.main import create_app
from paisa360_api.modules.accounts.application.balances import read_balance
from paisa360_api.modules.accounts.domain.entities import Account
from paisa360_api.modules.accounts.infrastructure.balances import SqlBalanceRepository
from paisa360_api.modules.accounts.infrastructure.repository import SqlAccountRepository
from paisa360_api.modules.export.reader import financial_record_reader
from paisa360_api.modules.jobs.domain.job import PLAID_TRANSACTION_SYNC, Job
from paisa360_api.modules.jobs.infrastructure.outbox import SqlOutboxWriter
from paisa360_api.modules.ledger.domain.entities import JournalEntry, Posting
from paisa360_api.modules.plaid.connections import PlaidConnections
from paisa360_api.modules.plaid.credentials import PlaidCredentialStore
from paisa360_api.modules.plaid.exchange import PlaidItem
from paisa360_api.modules.plaid.initial_sync import PlaidAccount, PlaidInitialSync
from paisa360_api.modules.plaid.link import PlaidLink, PlaidLinkToken
from paisa360_api.modules.plaid.token_crypto import PlaidTokenCipher, PlaidTokenError
from paisa360_api.modules.plaid.transaction_sync import (
    PaginationMutation,
    PlaidTransaction,
    PlaidTransactionSync,
    SyncPage,
)
from paisa360_api.modules.plaid.webhook import PlaidWebhook
from paisa360_api.persistence.database import migration_engine, runtime_engine, session_factory
from paisa360_api.persistence.models import (
    Account as AccountRow,
)
from paisa360_api.persistence.models import (
    Consent,
    Institution,
    JournalPosting,
    LedgerAccount,
    OutboxMessage,
    ProviderConnection,
    ProviderObservation,
    User,
)

OWNER = UUID(int=1)
OTHER = UUID(int=2)
LEDGER = UUID(int=11)
COUNTERPART = UUID(int=12)
ACCOUNT = UUID(int=21)
ENTRY = UUID(int=31)
JOB = UUID(int=41)


async def verify_plaid_credentials(sessions: async_sessionmaker[AsyncSession]) -> None:
    connection_id = UUID(int=51)
    token = "access-sandbox-synthetic"
    old_key, new_key = bytes([1]) * 32, bytes([2]) * 32
    old = PlaidTokenCipher("old", {"old": old_key})
    rollover = PlaidTokenCipher("new", {"old": old_key, "new": new_key})
    current = PlaidTokenCipher("new", {"new": new_key})

    async with sessions.begin() as session:
        institution = Institution(provider="plaid", name="Synthetic bank", external_id="tc-pld-003")
        session.add(institution)
        await session.flush()
        session.add(
            ProviderConnection(
                id=connection_id,
                owner_id=OWNER,
                institution_id=institution.id,
                provider="plaid",
                provider_environment="sandbox",
                external_id="tc-pld-003",
            )
        )
        await PlaidCredentialStore(session, old).write(OWNER, connection_id, token)

    async with sessions.begin() as session:
        stored = await session.get(ProviderConnection, connection_id)
        assert stored is not None and stored.plaid_token_ciphertext is not None
        assert stored.plaid_token_ciphertext.startswith("v1.old.")
        assert token not in stored.plaid_token_ciphertext
        assert stored.credential_ref is None
        assert await PlaidCredentialStore(session, old).read(OTHER, connection_id) is None
        try:
            await PlaidCredentialStore(session, current).read(OWNER, connection_id)
        except PlaidTokenError:
            pass
        else:
            raise AssertionError("Credential decrypted without its encryption key.")
        assert await PlaidCredentialStore(session, rollover).rotate(OWNER, connection_id)

    async with sessions.begin() as session:
        store = PlaidCredentialStore(session, current)
        assert await store.read(OWNER, connection_id) == token
        assert not await store.rotate(OWNER, connection_id)

    record = await financial_record_reader(sessions)("provider_connections", OWNER, connection_id)
    assert record is not None
    assert "plaid_token_ciphertext" not in record and "credential_ref" not in record
    print(
        "PASS TC-PLD-003 Plaid ciphertext storage, owner isolation, key rollover and export exclusion"
    )


async def verify_plaid_exchange(sessions: async_sessionmaker[AsyncSession]) -> None:
    calls: list[str] = []

    def redeem(public_token: str) -> PlaidItem:
        calls.append(public_token)
        return PlaidItem(
            public_token, "access-sandbox-synthetic", "ins_synthetic", "Synthetic bank"
        )

    cipher = PlaidTokenCipher("test", {"test": bytes([3]) * 32})
    config = {
        "APP_ENV": "e0",
        "PLAID_ENV": "sandbox",
        "ENABLE_PLAID_LIVE": "false",
        "PLAID_CLIENT_ID": "syntheticClient",
        "PLAID_SECRET": token_hex(24),
        "PLAID_REDIRECT_URI": "http://localhost:3000/accounts/connect",
        "PLAID_WEBHOOK_URL": "https://api.example.test/plaid",
    }
    with patch.dict(os.environ, config):
        app = create_app()
    app.dependency_overrides[require_owner] = lambda: OWNER
    url = "/api/v1/plaid/exchange-public-token"
    async with AsyncExitStack() as stack:
        stack.enter_context(patch.object(PlaidTokenCipher, "from_env", return_value=cipher))
        stack.enter_context(patch.object(PlaidLink, "redeem_token", side_effect=redeem))
        await stack.enter_async_context(app.router.lifespan_context(app))
        client = await stack.enter_async_context(
            httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        )
        with patch.object(
            SqlOutboxWriter, "enqueue", side_effect=OperationalError(None, None, RuntimeError())
        ):
            response = await client.post(url, json={"public_token": "synthetic-failed"})
        assert response.status_code == 503
        async with sessions() as session:
            assert (
                await session.scalar(
                    select(ProviderConnection.id).where(
                        ProviderConnection.external_id == "synthetic-failed"
                    )
                )
                is None
            )

        body = {"public_token": "public-sandbox-synthetic"}
        first, second = await asyncio.gather(
            client.post(url, json=body), client.post(url, json=body)
        )
        assert first.status_code == second.status_code == 200
        assert first.headers["cache-control"] == "no-store"
        assert first.json() == second.json()
        assert set(first.json()) == {"connection_id"}
        assert calls == ["synthetic-failed", body["public_token"]]
        connection_id = UUID(first.json()["connection_id"])
        async with sessions() as session:
            connection = await session.get(ProviderConnection, connection_id)
            assert connection is not None and connection.plaid_token_ciphertext is not None
            assert body["public_token"] != connection.plaid_public_token_digest
            assert (
                await PlaidCredentialStore(session, cipher).read(OWNER, connection_id)
                == "access-sandbox-synthetic"
            )
            jobs = (
                await session.scalars(
                    select(OutboxMessage).where(OutboxMessage.kind == "plaid.initial_sync")
                )
            ).all()
            assert len(jobs) == 1 and jobs[0].payload["resource_id"] == str(connection_id)
        # PFA1-135: the same bank, still connected, isn't exchanged, so no Plaid Item is used.
        again = {"public_token": "public-sandbox-again", "institution_id": "ins_synthetic"}
        duplicate = await client.post(url, json=again)
        assert duplicate.status_code == 409
        assert duplicate.json()["code"] == "PLAID_ITEM_EXISTS"
        assert len(calls) == 2
        # Asked to link it again, the exchange goes ahead. A failed write keeps this check
        # from leaving a second connection behind.
        with patch.object(
            SqlOutboxWriter, "enqueue", side_effect=OperationalError(None, None, RuntimeError())
        ):
            response = await client.post(url, json={**again, "link_again": True})
        assert response.status_code == 503
        assert calls[-1] == again["public_token"]
        calls.pop()
        app.dependency_overrides[require_owner] = lambda: OTHER
        assert (await client.post(url, json=body)).status_code == 409
        assert len(calls) == 2
    print("PASS PFA1-55 atomic Plaid exchange, initial sync outbox and concurrent replay isolation")
    print("PASS PFA1-135 a bank that's still connected isn't exchanged again unless asked")
    await verify_plaid_account_import(sessions, cipher, connection_id)
    await verify_plaid_transaction_sync(sessions, cipher, connection_id)
    await verify_plaid_connection_lifecycle(sessions, cipher, connection_id)


async def verify_plaid_connection_lifecycle(
    sessions: async_sessionmaker[AsyncSession], cipher: PlaidTokenCipher, connection_id: UUID
) -> None:
    app = create_app()
    app.state.plaid_connections = PlaidConnections(sessions, cipher, environment="sandbox")
    provider = Mock(spec=PlaidLink)
    app.state.plaid_link = provider
    expires = datetime.now(UTC) + timedelta(days=30)
    repair_link_token = f"link-sandbox-{token_urlsafe(24)}"
    provider.create_token.return_value = PlaidLinkToken(
        link_token=repair_link_token, expiration=expires
    )
    provider.check_item.return_value = (False, None)
    receiver = PlaidWebhook(sessions, lambda _: {}, environment="sandbox")
    prior = datetime.now(UTC) - timedelta(seconds=1)
    await receiver.mark_repair_required("public-sandbox-synthetic", prior)
    async with sessions.begin() as session:
        consent = Consent(
            owner_id=OWNER,
            connection_id=connection_id,
            effective_from=prior,
            scopes=["transactions"],
        )
        session.add(consent)
        await session.flush()
        consent_id = consent.id

    prefix = "/api/v1/plaid/connections"
    endpoint = f"{prefix}/{connection_id}"
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        assert (await client.get(prefix)).status_code == 401
        app.dependency_overrides[require_owner] = lambda: OTHER
        assert (await client.get(prefix)).json() == []
        assert (await client.post(f"{endpoint}/repair-token")).status_code == 404
        assert (await client.delete(endpoint)).status_code == 404
        provider.create_token.assert_not_called()
        provider.remove_item.assert_not_called()
        app.dependency_overrides[require_owner] = lambda: OWNER
        summary = (await client.get(prefix)).json()
        assert any(
            row["connection_id"] == str(connection_id) and row["status"] == "repair_required"
            for row in summary
        )
        token = await client.post(f"{endpoint}/repair-token")
        assert token.status_code == 200 and token.json()["link_token"] == repair_link_token
        provider.create_token.assert_called_once_with(OWNER, "access-sandbox-synthetic")
        assert (await client.post(f"{endpoint}/repair")).status_code == 409
        provider.check_item.return_value = (True, expires)
        assert (await client.post(f"{endpoint}/repair")).status_code == 204
        await receiver.mark_repair_required("public-sandbox-synthetic", prior)
        summary = next(
            row
            for row in (await client.get(prefix)).json()
            if row["connection_id"] == str(connection_id)
        )
        assert summary["status"] == "connected" and summary["consent_expires_at"] is not None

        provider.remove_item.side_effect = ValueError("synthetic provider failure")
        assert (await client.delete(endpoint)).status_code == 502
        async with sessions() as session:
            assert (
                await PlaidCredentialStore(session, cipher).read(OWNER, connection_id)
                == "access-sandbox-synthetic"
            )
        provider.remove_item.reset_mock(side_effect=True)
        assert (await client.delete(endpoint)).status_code == 204
        assert (await client.delete(endpoint)).status_code == 204
        provider.remove_item.assert_called_once_with("access-sandbox-synthetic")
        assert (await client.post(f"{endpoint}/repair-token")).status_code == 404
        summary = next(
            row
            for row in (await client.get(prefix)).json()
            if row["connection_id"] == str(connection_id)
        )
        assert summary["status"] == "disconnected"

    async with sessions() as session:
        connection = await session.get(ProviderConnection, connection_id)
        stored_consent = await session.get(Consent, consent_id)
        assert connection is not None and connection.plaid_token_ciphertext is None
        assert stored_consent is not None and stored_consent.effective_to is not None
        count = await session.scalar(
            select(func.count())
            .select_from(AccountRow)
            .where(AccountRow.connection_id == connection_id)
        )
        assert count == 3

    unused = Mock(side_effect=AssertionError("Disconnected connections cannot sync."))
    await PlaidTransactionSync(sessions, unused, cipher, environment="sandbox").sync(
        OWNER, connection_id
    )
    unused.assert_not_called()
    print(
        "PASS PFA1-60 owner-scoped repair, consent, disconnect failure, retention and sync denial"
    )


async def verify_plaid_transaction_sync(
    sessions: async_sessionmaker[AsyncSession], cipher: PlaidTokenCipher, connection_id: UUID
) -> None:
    requests: list[str | None] = []

    def transaction(reference: str, amount: str) -> PlaidTransaction:
        return PlaidTransaction("cached", reference, date(2026, 1, 1), "USD", Decimal(amount))

    def fetch(token: str, cursor: str | None) -> SyncPage:
        assert token == "access-sandbox-synthetic"
        requests.append(cursor)
        if cursor is None:
            if len(requests) == 1:
                return SyncPage((transaction("discarded", "-7"),), (), (), "invalidated", True)
            return SyncPage((transaction("updated", "-8"),), (), (), "middle", True)
        if cursor == "invalidated":
            raise PaginationMutation
        if cursor == "middle":
            return SyncPage((transaction("removed", "-10"),), (), (), "v1", False)
        if cursor == "v1":
            return SyncPage(
                (), (transaction("updated", "-9"),), (("cached", "removed"),), "v2", False
            )
        assert cursor == "v2"
        return SyncPage((), (), (), "v2", False)

    worker = PlaidTransactionSync(sessions, fetch, cipher, environment="sandbox")
    await worker.sync(OWNER, connection_id)
    assert requests == [None, "invalidated", None, "middle"]

    apply = worker._apply

    async def fail_after_write(
        session: AsyncSession, owner_id: UUID, resource_id: UUID, pages: tuple[SyncPage, ...]
    ) -> None:
        await apply(session, owner_id, resource_id, pages)
        await session.flush()
        raise OperationalError(None, None, RuntimeError())

    query = select(ProviderObservation).where(
        ProviderObservation.external_id.in_(("updated", "removed", "discarded"))
    )
    with patch.object(worker, "_apply", side_effect=fail_after_write):
        try:
            await worker.sync(OWNER, connection_id)
        except OperationalError:
            pass
        else:
            raise AssertionError("Expected the simulated database write failure.")

    async with sessions() as session:
        connection = await session.get(ProviderConnection, connection_id)
        assert connection is not None and connection.plaid_sync_cursor == "v1"
        rows = (await session.scalars(query)).all()
        assert len(rows) == 2
        assert all(row.status == "posted" and row.review_reason is None for row in rows)

    await worker.sync(OWNER, connection_id)
    await worker.sync(OWNER, connection_id)
    assert requests[-3:] == ["v1", "v1", "v2"]
    async with sessions() as session:
        connection = await session.get(ProviderConnection, connection_id)
        assert connection is not None and connection.plaid_sync_cursor == "v2"
        observations = (await session.scalars(query)).all()
        assert len(observations) == 2
        sources = {row.external_id: row for row in observations}
        assert sources["updated"].original_amount == Decimal(-9)
        assert sources["updated"].review_reason == "source_modified"
        assert sources["removed"].status == "removed"
        assert sources["removed"].review_reason == "source_removed"
    print("PASS PFA1-58 pagination restart, cursor rollback, edits/removals and replay")

    receiver = PlaidWebhook(sessions, lambda _: {}, environment="sandbox")
    await asyncio.gather(
        *(
            receiver.enqueue("public-sandbox-synthetic", "synthetic-verified-delivery")
            for _ in range(2)
        )
    )
    await receiver.enqueue("unknown-item", "synthetic-other-delivery")
    queue = select(OutboxMessage).where(OutboxMessage.kind == PLAID_TRANSACTION_SYNC)
    async with sessions() as session:
        jobs = (await session.scalars(queue)).all()
        # One job bootstraps Transactions Sync, and one is from the duplicated webhook.
        assert len(jobs) == 2
        assert all(
            job.owner_id == OWNER and job.payload["resource_id"] == str(connection_id)
            for job in jobs
        )
        assert all("synthetic-verified-delivery" not in str(job.payload) for job in jobs)

    def unexpected_fetch(_token: str) -> tuple[PlaidAccount, ...]:
        raise AssertionError("Account import has already completed.")

    queue_worker = PlaidInitialSync(
        sessions, unexpected_fetch, cipher, worker.sync, environment="sandbox"
    )
    now = datetime.now(UTC)
    assert await queue_worker.run_next(now)
    assert await queue_worker.run_next(now)
    assert not await queue_worker.run_next(now)
    async with sessions() as session:
        assert all(job.payload["status"] == "succeeded" for job in await session.scalars(queue))
    print("PASS PFA1-59 webhook deduplication, unknown Item acknowledgement and transaction worker")


async def verify_plaid_account_import(
    sessions: async_sessionmaker[AsyncSession], cipher: PlaidTokenCipher, connection_id: UUID
) -> None:
    calls = 0

    def fetch(token: str) -> tuple[PlaidAccount, ...]:
        nonlocal calls
        assert token == "access-sandbox-synthetic"
        calls += 1
        return (
            PlaidAccount("cached", "Cached checking", "USD", Decimal("12.34"), None),
            PlaidAccount("missing", "Missing balance", "USD", None, None),
            PlaidAccount(
                "reported-zero",
                "Reported zero",
                "USD",
                Decimal("0.000000001") if calls == 1 else Decimal(0),
                datetime.now(UTC),
            ),
        )

    worker = PlaidInitialSync(sessions, fetch, cipher, environment="sandbox")
    now = datetime.now(UTC)
    assert await worker.run_next(now)
    async with sessions() as session:
        assert not (
            await session.scalars(
                select(AccountRow).where(AccountRow.connection_id == connection_id)
            )
        ).all()
        job = await session.get(OutboxMessage, connection_id)
        assert job is not None and job.payload["failure_code"] == "HANDLER_FAILED"
    assert not await worker.run_next(now)
    assert (
        sum(
            await asyncio.gather(
                worker.run_next(now + timedelta(minutes=1)),
                worker.run_next(now + timedelta(minutes=1)),
            )
        )
        == 1
    )
    assert not await worker.run_next(now + timedelta(minutes=1))
    async with sessions() as session:
        job = await session.get(OutboxMessage, connection_id)
        assert job is not None and job.payload["status"] == "succeeded"
        rows = (
            await session.scalars(
                select(AccountRow).where(AccountRow.connection_id == connection_id)
            )
        ).all()
        assert len(rows) == 3 and all(
            row.owner_id == OWNER and row.currency == "USD" for row in rows
        )
        expected = {
            "cached": ("stale", Decimal("12.34")),
            "reported-zero": ("fresh", Decimal(0)),
            "missing": ("missing", None),
        }
        for row in rows:
            view = await read_balance(
                SqlAccountRepository(session),
                SqlBalanceRepository(session),
                owner_id=OWNER,
                account_id=row.id,
                as_of=datetime.now(UTC),
                max_age=timedelta(days=1),
            )
            assert view is not None and row.external_id is not None
            assert (view.status, view.valued_amount) == expected[row.external_id]
    assert calls == 2
    print(
        "PASS PFA1-57 atomic account import, retry, cached balance, reported zero and missing balance"
    )


async def verify() -> None:
    engine = runtime_engine()
    sessions = session_factory(engine)
    try:
        # Supabase Auth owns its users table, so the runtime role cannot seed it.
        admin = migration_engine(poolclass=NullPool)
        try:
            with admin.begin() as connection:
                connection.exec_driver_sql(
                    "INSERT INTO auth.users (id) VALUES (%s), (%s)", (OWNER, OTHER)
                )
        finally:
            admin.dispose()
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

        await verify_plaid_credentials(sessions)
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
        await verify_plaid_exchange(sessions)
    finally:
        await engine.dispose()


if __name__ == "__main__":
    target = os.environ["MIGRATION_DATABASE_URL"]
    if make_url(target).database != "paisa360_migration_test":
        raise ValueError("Use the disposable paisa360_migration_test database.")
    os.environ["DATABASE_URL"] = runtime_url(target)
    asyncio.run(verify(), loop_factory=asyncio.SelectorEventLoop)
