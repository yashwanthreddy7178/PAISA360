"""Check transaction filters and the monthly summary against synthetic PostgreSQL data (PFA1-119)."""

import asyncio
import os
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any, cast
from uuid import UUID, uuid4

import httpx
from check_migrations import runtime_url
from fastapi import Request
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from paisa360_api.dependencies import ApiDependencies
from paisa360_api.main import create_app, database_lifespan


def month_start(today: date, back: int) -> date:
    month = today.month - back
    year = today.year + (month - 1) // 12
    return date(year, (month - 1) % 12 + 1, 1)


def main() -> None:
    url = make_url(os.environ["MIGRATION_DATABASE_URL"])
    if url.database != "paisa360_migration_test":
        raise ValueError("Use the disposable paisa360_migration_test database.")
    os.environ["DATABASE_URL"] = runtime_url(os.environ["MIGRATION_DATABASE_URL"])
    engine = create_engine(url.set(drivername="postgresql+psycopg"), hide_parameters=True)
    owner, other = uuid4(), uuid4()
    with engine.begin() as db:
        for user in (owner, other):
            db.execute(text("INSERT INTO auth.users (id) VALUES (:id)"), {"id": user})
            db.execute(
                text("INSERT INTO paisa360.users (id) VALUES (:id) ON CONFLICT DO NOTHING"),
                {"id": user},
            )

    async def resolve(request: Request) -> UUID | None:
        return {"owner": owner, "other": other}.get(request.headers.get("Authorization", ""))

    today = datetime.now(UTC).date()
    m2, m1, m0 = (month_start(today, back) for back in (2, 1, 0))
    application = create_app(dependencies=ApiDependencies(resolve_owner=resolve))
    application.router.lifespan_context = database_lifespan
    with TestClient(
        application,
        base_url="http://testserver/api/v1",
        backend_options={"loop_factory": asyncio.SelectorEventLoop},
    ) as client:

        def call(
            method: str, path: str, status: int = 200, who: str = "owner", **kwargs: Any
        ) -> httpx.Response:
            response = client.request(method, path, headers={"Authorization": who}, **kwargs)
            assert response.status_code == status, (path, response.status_code, response.text)
            return cast(httpx.Response, response)

        def account(name: str, currency: str = "USD", who: str = "owner") -> str:
            body = {
                "name": name,
                "kind": "asset",
                "opening_balance": "5000",
                "opened_on": str(m2),
                "currency": currency,
            }
            return str(call("POST", "manual-accounts", 201, who=who, json=body).json()["id"])

        def category(name: str, kind: str = "expense", who: str = "owner") -> str:
            body = {"name": name, "kind": kind}
            return str(call("POST", "categories", 201, who=who, json=body).json()["id"])

        def spend(account_id: str, day: date, amount: str, category_id: str, kind: str) -> str:
            body = {
                "account_id": account_id,
                "effective_date": str(day),
                "kind": kind,
                "amount": amount,
                "merchant": "Synthetic merchant",
                "category_id": category_id,
            }
            return str(call("POST", "transactions", 201, json=body).json()["id"])

        checking, card, rupees = account("Checking"), account("Card"), account("Rupees", "INR")
        groceries, rent, dining = category("Groceries"), category("Rent"), category("Dining")
        salary = category("Salary", "income")
        foreign_account = account("Other checking", who="other")
        foreign_category = category("Other groceries", who="other")

        early_groceries = spend(checking, m2, "40.00", groceries, "expense")
        pay = spend(checking, m2, "1000.00", salary, "income")
        rent_paid = spend(checking, m1, "900.00", rent, "expense")
        split = spend(card, m1, "100.00", groceries, "expense")
        call(
            "PUT",
            f"transactions/{split}/splits",
            json={
                "allocations": [
                    {"category_id": rent, "amount": "70.00"},
                    {"category_id": dining, "amount": "30.00"},
                ]
            },
        )
        rupee_groceries = spend(rupees, m1, "500.00", groceries, "expense")
        recent = spend(checking, m0, "25.50", groceries, "expense")

    with engine.begin() as db:
        transfer = str(
            db.execute(
                text("""
                    INSERT INTO paisa360.transactions
                        (owner_id, account_id, destination_account_id, effective_date,
                         currency, amount, kind)
                    VALUES (:owner, :source, :destination, :day, 'USD', 200, 'transfer')
                    RETURNING id
                """),
                {"owner": owner, "source": UUID(checking), "destination": UUID(card), "day": m1},
            ).scalar_one()
        )

    with TestClient(
        application,
        base_url="http://testserver/api/v1",
        backend_options={"loop_factory": asyncio.SelectorEventLoop},
    ) as client:

        def ids(who: str = "owner", **params: object) -> list[str]:
            response = client.get(
                "transactions", headers={"Authorization": who}, params={"limit": 100, **params}
            )
            assert response.status_code == 200, (params, response.text)
            return [row["id"] for row in response.json()]

        everything = ids()
        assert set(everything) == {
            early_groceries,
            pay,
            rent_paid,
            split,
            rupee_groceries,
            recent,
            transfer,
        }
        listed = client.get(
            "transactions", headers={"Authorization": "owner"}, params={"limit": 100}
        ).json()
        order = [(row["effective_date"], row["id"]) for row in listed]
        assert order == sorted(order, reverse=True), "newest first, then ID descending"
        # PFA1-127: the list says which transactions are split across categories.
        assert {row["id"] for row in listed if row["split"]} == {split}

        def same(actual: list[str], *expected: str) -> None:
            assert set(actual) == set(expected) and len(actual) == len(expected), (
                actual,
                expected,
            )

        same(ids(month=str(m1)[:7]), rent_paid, split, rupee_groceries, transfer)
        same(
            ids(start=str(m2), end=str(m1)),
            early_groceries,
            pay,
            rent_paid,
            split,
            rupee_groceries,
            transfer,
        )
        same(ids(start=str(m0)), recent)
        same(ids(account_id=checking), early_groceries, pay, rent_paid, recent, transfer)
        same(ids(account_id=card), split, transfer)
        # A split transaction belongs to its split categories, not its original one.
        same(ids(category_id=groceries), early_groceries, rupee_groceries, recent)
        same(ids(category_id=rent), rent_paid, split)
        same(ids(category_id=dining), split)
        same(ids(month=str(m0)[:7], account_id=checking, category_id=groceries), recent)
        same(ids(account_id=foreign_account))
        same(ids(category_id=foreign_category))
        same(ids(who="other"))

        for params in ({}, {"account_id": checking}):
            pages: list[str] = []
            after = None
            while True:
                query = {**params, "limit": 2, **({"after": after} if after else {})}
                page = [
                    row["id"]
                    for row in client.get(
                        "transactions", headers={"Authorization": "owner"}, params=query
                    ).json()
                ]
                if not page:
                    break
                pages += page
                after = page[-1]
            assert pages == ids(**params), (params, pages)

        for invalid in (
            {"month": "2026-13"},
            {"month": "0000-01"},
            {"month": str(m1)[:7], "start": str(m1)},
            {"start": str(m1), "end": str(m2)},
            {"after": str(uuid4())},
            {"account_id": "not-a-uuid"},
        ):
            response = client.get(
                "transactions", headers={"Authorization": "owner"}, params=invalid
            )
            assert response.status_code == 422, (invalid, response.status_code)
        summary_invalid = client.get(
            "transactions/summary", headers={"Authorization": "owner"}, params={"month": "x"}
        )
        assert summary_invalid.status_code == 422

        def summary(who: str = "owner", **params: object) -> list[tuple[Any, ...]]:
            response = client.get(
                "transactions/summary", headers={"Authorization": who}, params=params
            )
            assert response.status_code == 200, (params, response.text)
            assert response.headers.get("Cache-Control") == "private, no-store"
            return [
                (
                    row["month"],
                    row["currency"],
                    Decimal(row["income"]),
                    Decimal(row["expenses"]),
                    row["transactions"],
                )
                for row in response.json()
            ]

        months = (str(m2)[:7], str(m1)[:7], str(m0)[:7])
        assert summary() == [
            (months[0], "USD", Decimal(1000), Decimal(40), 2),
            (months[1], "INR", Decimal(0), Decimal(500), 1),
            (months[1], "USD", Decimal(0), Decimal(1000), 2),
            (months[2], "USD", Decimal(0), Decimal("25.50"), 1),
        ], summary()
        assert summary(category_id=rent) == [(months[1], "USD", 0, Decimal(970), 2)]
        assert summary(category_id=dining) == [(months[1], "USD", 0, Decimal(30), 1)]
        assert summary(account_id=card) == [(months[1], "USD", 0, Decimal(100), 1)]
        assert summary(month=months[2]) == [(months[2], "USD", 0, Decimal("25.50"), 1)]
        assert summary(category_id=foreign_category) == []
        assert summary(who="other") == []

        cleared = client.put(
            f"transactions/{split}/splits",
            headers={"Authorization": "owner"},
            json={"allocations": []},
        )
        assert cleared.status_code == 200, cleared.text
        unsplit = client.get(
            "transactions", headers={"Authorization": "owner"}, params={"limit": 100}
        ).json()
        assert not any(row["split"] for row in unsplit)
    engine.dispose()
    print(
        "PASS transaction filters: month, date range, account (with incoming transfers) and "
        "category (by split allocation) filters, newest-first cursor paging, owner scope and "
        "validation; monthly income and spending per currency, excluding transfers; split flag"
    )


if __name__ == "__main__":
    main()
