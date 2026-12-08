"""Check accepting recurring-expense suggestions as bills on PostgreSQL (PFA1-130)."""

import asyncio
import os
from datetime import UTC, datetime, timedelta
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

    async def resolve(request: Request) -> UUID | None:
        return {"owner": owner, "other": other}.get(request.headers.get("Authorization", ""))

    application = create_app(dependencies=ApiDependencies(resolve_owner=resolve))
    application.router.lifespan_context = database_lifespan
    today = datetime.now(UTC).date()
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

        account = call(
            "POST",
            "manual-accounts",
            201,
            json={
                "name": "Synthetic checking",
                "kind": "asset",
                "opening_balance": "1000",
                "opened_on": str(today - timedelta(days=120)),
                "currency": "USD",
            },
        ).json()["id"]
        # A monthly charge three times, so the next one is about 25 days away.
        for days in (65, 35, 5):
            call(
                "POST",
                "transactions",
                201,
                json={
                    "account_id": account,
                    "effective_date": str(today - timedelta(days=days)),
                    "kind": "expense",
                    "amount": "49.99",
                    "merchant": "Synthetic Gym",
                },
            )
        [suggestion] = call("GET", "recurring-expenses/suggestions").json()
        assert suggestion["merchant"] == "Synthetic Gym"
        assert Decimal(suggestion["amount"]) == Decimal("49.99")
        bill = {
            "name": "Synthetic Gym",
            "amount": "49.99",
            "currency": "USD",
            "first_due_on": suggestion["next_on"],
            "recurrence": "monthly",
            "time_zone": "America/Phoenix",
            "reminder_days": 3,
            "reminders_enabled": True,
        }
        acceptance = {"account_id": account, "merchant": "synthetic  gym", "bill": bill}

        # Rejections save neither the bill nor the decision.
        call(
            "POST",
            "recurring-expenses/accept",
            422,
            json={**acceptance, "bill": {**bill, "currency": "INR"}},
        )
        call(
            "POST",
            "recurring-expenses/accept",
            422,
            json={**acceptance, "bill": {**bill, "time_zone": "Mars/Base"}},
        )
        call("POST", "recurring-expenses/accept", 404, json={**acceptance, "merchant": "Unknown"})
        call("POST", "recurring-expenses/accept", 404, "other", json=acceptance)
        assert call("GET", "recurring-expenses/suggestions").json() == [suggestion]
        assert call("GET", "bills").json()["schedules"] == []

        created = call("POST", "recurring-expenses/accept", 201, json=acceptance)
        assert created.headers.get("Cache-Control") == "private, no-store"
        view = created.json()
        assert view["name"] == "Synthetic Gym" and view["recurrence"] == "monthly"
        assert view["first_due_on"] == suggestion["next_on"]
        assert Decimal(view["amount"]) == Decimal("49.99")

        assert call("GET", "recurring-expenses/suggestions").json() == []
        bills = call("GET", "bills").json()
        assert [item["id"] for item in bills["schedules"]] == [view["id"]]
        assert [item["bill_id"] for item in bills["occurrences"]] == [view["id"]]
        assert Decimal(bills["upcoming_by_currency"]["USD"]) == Decimal("49.99")
        upcoming = call("GET", "dashboard").json()["upcoming_bills"]
        assert [item["merchant"] for item in upcoming] == ["Synthetic Gym"]
        # Accepting again would add a second bill for the same expense.
        call("POST", "recurring-expenses/accept", 409, json=acceptance)
        assert len(call("GET", "bills").json()["schedules"]) == 1
        assert call("GET", "bills", who="other").json()["schedules"] == []

        # A dismissed suggestion can still be accepted later.
        call(
            "PUT",
            "recurring-expenses/decision",
            json={"account_id": account, "merchant": "Synthetic Gym", "dismissed": True},
        )
        assert call("GET", "dashboard").json()["upcoming_bills"] == []
        call("POST", "recurring-expenses/accept", 201, json=acceptance)
        assert len(call("GET", "bills").json()["schedules"]) == 2
    with engine.begin() as db:
        decisions = db.execute(
            text("SELECT count(*) FROM paisa360.recurring_expenses WHERE owner_id = :owner"),
            {"owner": owner},
        ).scalar_one()
    assert decisions == 1, decisions
    engine.dispose()
    print(
        "PASS PFA1-130 accepting a suggestion creates its bill and decision together; "
        "rejections save neither; repeat acceptance refused; owner isolation"
    )


if __name__ == "__main__":
    main()
