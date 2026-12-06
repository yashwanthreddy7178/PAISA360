"""TC-BE-004 and TC-BE-002 with synthetic owner-scoped queries."""

import sqlite3
import unittest
from contextlib import closing
from typing import Annotated
from unittest.mock import AsyncMock
from uuid import UUID

import httpx
from fastapi import HTTPException, Query, Request

from paisa360_api.dependencies import ApiDependencies, AuthenticatedOwner
from paisa360_api.main import create_app
from paisa360_api.modules.accounts.application.pagination import InvalidAccountCursor, list_accounts
from paisa360_api.modules.accounts.application.ports import AccountRepository, AccountSort
from paisa360_api.modules.accounts.domain.entities import Account, Currency
from paisa360_api.modules.accounts.presentation.pagination import AccountPageQuery


class AccountPaginationTest(unittest.IsolatedAsyncioTestCase):
    async def test_account_pages_are_exclusive_validated_and_owner_scoped(self) -> None:
        owner, other = UUID(int=100), UUID(int=101)
        with closing(sqlite3.connect(":memory:")) as database:
            database.execute(
                "CREATE TABLE accounts (id TEXT PRIMARY KEY, owner_id TEXT, currency TEXT)"
            )
            database.executemany(
                "INSERT INTO accounts VALUES (?, ?, ?)",
                [(str(UUID(int=i)), str(owner), "USD") for i in (1, 3, 5, 6, 8)]
                + [(str(UUID(int=2)), str(other), "USD"), (str(UUID(int=4)), str(owner), "INR")],
            )

            async def fetch_page(
                *,
                owner_id: UUID,
                currency: Currency | None,
                sort: AccountSort,
                after: UUID | None,
                limit: int,
            ) -> list[Account]:
                operator, direction = (">", "ASC") if sort == "id" else ("<", "DESC")
                rows = database.execute(
                    f"""SELECT id, currency FROM accounts
                        WHERE owner_id = ? AND (? IS NULL OR currency = ?)
                          AND (? IS NULL OR id {operator} ?)
                        ORDER BY id {direction} LIMIT ?""",
                    (
                        str(owner_id),
                        currency,
                        currency,
                        after and str(after),
                        after and str(after),
                        limit,
                    ),
                )
                return [
                    Account(UUID(account_id), owner_id, "Synthetic account", row_currency)
                    for account_id, row_currency in rows
                ]

            repository = AsyncMock(spec=AccountRepository)
            repository.fetch_page.side_effect = fetch_page

            async def resolve_owner(request: Request) -> UUID | None:
                return {"owner": owner, "other": other}.get(request.cookies.get("session", ""))

            app = create_app(dependencies=ApiDependencies(resolve_owner=resolve_owner))

            @app.get("/synthetic/accounts")
            async def accounts(
                scope: AuthenticatedOwner, query: Annotated[AccountPageQuery, Query()]
            ) -> dict[str, list[int] | str | None]:
                try:
                    page = await list_accounts(
                        repository,
                        owner_id=scope,
                        cursor_key=b"s" * 32,
                        limit=query.limit,
                        sort=query.sort,
                        currency=query.currency,
                        cursor=query.cursor,
                    )
                except InvalidAccountCursor:
                    raise HTTPException(400) from None
                return {"ids": [item.id.int for item in page.items], "nextCursor": page.next_cursor}

            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://testserver"
            ) as client:
                path = "/synthetic/accounts"
                headers = {"Cookie": "session=owner"}
                for sort, expected in (("id", [1, 3, 5, 6, 8]), ("-id", [8, 6, 5, 3, 1])):
                    params = {"limit": "2", "currency": "USD", "sort": sort}
                    seen = []
                    for size in (2, 2, 1):
                        response = await client.get(path, params=params, headers=headers)
                        self.assertEqual(response.status_code, 200)
                        body = response.json()
                        self.assertEqual(len(body["ids"]), size)
                        seen.extend(body["ids"])
                        if size == 2:
                            params["cursor"] = body["nextCursor"]
                        else:
                            self.assertIsNone(body["nextCursor"])
                    self.assertEqual(seen, expected)

                first = await client.get(
                    path, params={"limit": 1, "currency": "USD"}, headers=headers
                )
                cursor = first.json()["nextCursor"]
                bound = {"cursor": cursor, "currency": "USD"}
                queries = (
                    ({"cursor": "x" * 64}, headers, 400),
                    ({"cursor": "short"}, headers, 422),
                    ({**bound, "sort": "-id"}, headers, 400),
                    ({**bound, "currency": "INR"}, headers, 400),
                    (bound, {"Cookie": "session=other"}, 400),
                    ({"sort": "name"}, headers, 422),
                    ({"currency": "EUR"}, headers, 422),
                    ({"limit": "101"}, headers, 422),
                    ({"owner_id": str(other)}, headers, 422),
                )
                queries_before = repository.fetch_page.await_count
                for params, request_headers, status in queries:
                    with self.subTest(params=params):
                        response = await client.get(path, params=params, headers=request_headers)
                        self.assertEqual(response.status_code, status)
                self.assertEqual(repository.fetch_page.await_count, queries_before)

                response = await client.get(path, params={"currency": "INR"}, headers=headers)
                self.assertEqual(response.json(), {"ids": [4], "nextCursor": None})
