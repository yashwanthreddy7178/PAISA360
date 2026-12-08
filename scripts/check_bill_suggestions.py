"""Check accepting recurring-expense suggestions as bills on PostgreSQL (PFA1-130)."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal

from api_checks import api_client, migration_engine, synthetic_owners
from sqlalchemy import text


def main() -> None:
    engine = migration_engine()
    owners = synthetic_owners(engine, "owner", "other")
    owner = owners["owner"]
    today = datetime.now(UTC).date()
    with api_client(owners) as check:
        call = check.call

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
