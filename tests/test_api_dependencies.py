"""TC-BE-005 transaction and adapter substitution checks."""

import sqlite3
import unittest
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, closing
from datetime import date
from typing import Annotated, Literal
from unittest.mock import AsyncMock
from uuid import UUID

import httpx
from fastapi import Depends, HTTPException

from paisa360_api.dependencies import (
    ApiDependencies,
    get_account_repository,
    get_bank_provider,
    get_journal_repository,
)
from paisa360_api.main import create_app
from paisa360_api.modules.accounts.application.ports import (
    AccountRepository,
    BankProvider,
    ProviderAccount,
)
from paisa360_api.modules.accounts.domain.entities import Account
from paisa360_api.modules.ledger.application.ports import JournalRepository
from paisa360_api.modules.ledger.domain.entities import JournalEntry
from paisa360_api.unit_of_work import UnitOfWork


class ApiDependenciesTest(unittest.IsolatedAsyncioTestCase):
    async def test_repositories_share_one_transaction_and_rollback_on_failure(self) -> None:
        for outcome in ("success", "handler-error", "commit-error"):
            with (
                self.subTest(outcome=outcome),
                closing(sqlite3.connect(":memory:", autocommit=True)) as database,
            ):
                await self.exercise_transaction(database, outcome)

    async def exercise_transaction(
        self,
        database: sqlite3.Connection,
        outcome: Literal["success", "handler-error", "commit-error"],
    ) -> None:
        database.executescript(
            """
            PRAGMA foreign_keys = ON;
            CREATE TABLE accounts (id TEXT PRIMARY KEY);
            CREATE TABLE journals (
                id TEXT PRIMARY KEY,
                account_id TEXT REFERENCES accounts(id) DEFERRABLE INITIALLY DEFERRED
            );
            """
        )
        owner = UUID(int=1)
        account = Account(UUID(int=2), owner, "Synthetic checking", "USD")
        journal = JournalEntry(UUID(int=3), owner, date(2026, 1, 1), ())
        account_repo = AsyncMock(spec=AccountRepository)
        journal_repo = AsyncMock(spec=JournalRepository)
        parent_id = UUID(int=4) if outcome == "commit-error" else account.id
        account_repo.save.side_effect = lambda entry: database.execute(
            "INSERT INTO accounts VALUES (?)", (str(entry.id),)
        )
        journal_repo.append.side_effect = lambda entry: database.execute(
            "INSERT INTO journals VALUES (?, ?)", (str(entry.id), str(parent_id))
        )
        transaction = AsyncMock(spec=UnitOfWork)
        transaction.accounts = account_repo
        transaction.journals = journal_repo
        transaction.commit.side_effect = lambda: database.execute("COMMIT")
        transaction.rollback.side_effect = lambda: database.execute("ROLLBACK")
        opened = 0

        @asynccontextmanager
        async def open_transaction() -> AsyncIterator[UnitOfWork]:
            nonlocal opened
            opened += 1
            database.execute("BEGIN")
            try:
                yield transaction
            finally:
                self.assertFalse(database.in_transaction)

        app = create_app(dependencies=ApiDependencies(unit_of_work_factory=open_transaction))

        @app.post("/synthetic")
        async def write(
            accounts: Annotated[AccountRepository, Depends(get_account_repository)],
            journals: Annotated[JournalRepository, Depends(get_journal_repository)],
        ) -> dict[str, bool]:
            await accounts.save(account)
            await journals.append(journal)
            if outcome == "handler-error":
                raise HTTPException(status_code=409)
            return {"saved": True}

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app, raise_app_exceptions=False),
            base_url="http://testserver",
        ) as client:
            response = await client.post("/synthetic")

        expected_status = {"success": 200, "handler-error": 409, "commit-error": 500}
        self.assertEqual(response.status_code, expected_status[outcome])
        self.assertEqual(opened, 1)
        account_repo.save.assert_awaited_once_with(account)
        journal_repo.append.assert_awaited_once_with(journal)
        self.assertEqual(transaction.commit.await_count, int(outcome != "handler-error"))
        self.assertEqual(transaction.rollback.await_count, int(outcome != "success"))
        expected_rows = int(outcome == "success")
        self.assertEqual(
            database.execute("SELECT COUNT(*) FROM accounts").fetchone(), (expected_rows,)
        )
        self.assertEqual(
            database.execute("SELECT COUNT(*) FROM journals").fetchone(), (expected_rows,)
        )

    async def test_provider_can_be_overridden_and_unconfigured_adapters_fail_closed(self) -> None:
        configured = AsyncMock(spec=BankProvider)
        replacement = AsyncMock(spec=BankProvider)
        replacement.list_accounts.return_value = (ProviderAccount("synthetic", "Checking", "USD"),)
        app = create_app(dependencies=ApiDependencies(bank_provider=configured))

        @app.get("/synthetic/provider")
        async def read(provider: Annotated[BankProvider, Depends(get_bank_provider)]) -> list[str]:
            accounts = await provider.list_accounts("synthetic-token")
            return [account.external_id for account in accounts]

        @app.get("/synthetic/repository")
        async def repository(
            accounts: Annotated[AccountRepository, Depends(get_account_repository)],
        ) -> None:
            self.fail("No repository should be available")

        app.dependency_overrides[get_bank_provider] = lambda: replacement
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            response = await client.get("/synthetic/provider")
            self.assertEqual(response.json(), ["synthetic"])
            self.assertEqual((await client.get("/synthetic/repository")).status_code, 503)
        replacement.list_accounts.assert_awaited_once_with("synthetic-token")
        configured.list_accounts.assert_not_awaited()

        unconfigured = create_app()
        unconfigured.get("/synthetic/provider")(read)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=unconfigured), base_url="http://testserver"
        ) as client:
            self.assertEqual((await client.get("/synthetic/provider")).status_code, 503)
