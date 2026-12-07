"""Check stored debts against synthetic PostgreSQL data (PFA1-126)."""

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
    # The new owner has no paisa360.users row yet; creating a debt must add it.
    owner, other, newcomer = uuid4(), uuid4(), uuid4()
    with engine.begin() as db:
        for user in (owner, other, newcomer):
            db.execute(text("INSERT INTO auth.users (id) VALUES (:id)"), {"id": user})

    async def resolve(request: Request) -> UUID | None:
        return {"owner": owner, "other": other, "newcomer": newcomer}.get(
            request.headers.get("Authorization", "")
        )

    application = create_app(dependencies=ApiDependencies(resolve_owner=resolve))
    application.router.lifespan_context = database_lifespan
    today = datetime.now(UTC).date()
    originated = today - timedelta(days=400)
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
            if status < 300:
                assert response.headers.get("Cache-Control") == "private, no-store"
            return cast(httpx.Response, response)

        def manual(name: str, kind: str, currency: str, who: str = "owner") -> str:
            body = {
                "name": name,
                "kind": kind,
                "currency": currency,
                "opening_balance": "100",
                "opened_on": str(originated),
            }
            return str(call("POST", "manual-accounts", 201, who, json=body).json()["id"])

        loan_account = manual("Synthetic loan account", "liability", "INR")
        savings = manual("Synthetic savings", "asset", "INR")
        dollar_card = manual("Synthetic dollar card", "liability", "USD")
        closed_loan = manual("Synthetic closed loan", "liability", "INR")
        call("PATCH", f"manual-accounts/{closed_loan}", json={"archived": True})
        foreign_loan = manual("Other owner loan", "liability", "INR", "other")
        with engine.begin() as db:
            institution = db.execute(
                text("""
                    INSERT INTO paisa360.institutions (provider, external_id, name)
                    VALUES ('plaid', :external, 'Synthetic Lender') RETURNING id
                """),
                {"external": f"ins-{uuid4()}"},
            ).scalar_one()
            link = db.execute(
                text("""
                    INSERT INTO paisa360.provider_connections
                        (owner_id, institution_id, provider, provider_environment, external_id)
                    VALUES (:owner, :institution, 'plaid', 'sandbox', :external) RETURNING id
                """),
                {"owner": owner, "institution": institution, "external": f"item-{uuid4()}"},
            ).scalar_one()
            linked_loan = str(
                db.execute(
                    text("""
                        INSERT INTO paisa360.accounts
                            (owner_id, connection_id, external_id, name, currency, linked_kind)
                        VALUES (:owner, :link, :external, 'Plaid student loan', 'USD', 'liability')
                        RETURNING id
                    """),
                    {"owner": owner, "link": link, "external": f"acct-{uuid4()}"},
                ).scalar_one()
            )

        loan = {
            "name": " Synthetic education loan ",
            "currency": "INR",
            "original_principal": "500000.00",
            "minimum_payment": "10624.50",
            "term_months": 60,
            "originated_on": str(originated),
            "annual_rate": "0.0950",
            "account_id": loan_account,
        }
        assert client.get("debts").status_code == 401
        assert client.post("debts", json=loan).status_code == 401
        for change in (
            {"original_principal": "0"},
            {"original_principal": "-5"},
            {"original_principal": "1.123456789"},
            {"minimum_payment": "-1"},
            {"term_months": 0},
            {"term_months": 601},
            {"term_months": "60"},
            {"originated_on": str(today + timedelta(days=1))},
            {"annual_rate": "-0.01"},
            {"annual_rate": "10000"},
            {"annual_rate": "0.123456789"},
            {"name": "   "},
            {"name": "x" * 121},
            {"currency": "EUR"},
            {"lender": "Synthetic Bank"},
            {"account_id": savings},
            {"account_id": closed_loan},
            {"account_id": dollar_card},
            {"account_id": foreign_loan},
            {"account_id": str(uuid4())},
        ):
            call("POST", "debts", 422, json={**loan, **change})

        created = call("POST", "debts", 201, json=loan).json()
        debt = created["id"]
        assert created["name"] == "Synthetic education loan"
        assert created["account_id"] == loan_account and created["closed_on"] is None
        assert (created["term_months"], created["originated_on"]) == (60, str(originated))
        assert Decimal(created["original_principal"]) == Decimal(500000)
        assert Decimal(created["minimum_payment"]) == Decimal("10624.5")
        assert Decimal(created["annual_rate"]) == Decimal("0.095")
        assert [rate["effective_from"] for rate in created["rates"]] == [str(originated)]

        student = call(
            "POST",
            "debts",
            201,
            json={
                **loan,
                "name": "A synthetic student loan",
                "currency": "USD",
                "account_id": linked_loan,
            },
        ).json()
        assert student["account_id"] == linked_loan
        # An interest-free loan with no minimum payment. Stored zeros stay fixed-point.
        unlinked = {
            **loan,
            "name": "Synthetic family loan",
            "account_id": None,
            "minimum_payment": "0",
            "annual_rate": "0",
        }
        family = call("POST", "debts", 201, "newcomer", json=unlinked).json()
        assert family["minimum_payment"] == "0.00000000"
        assert family["annual_rate"] == family["rates"][0]["annual_rate"] == "0.00000000"
        assert created["original_principal"] == "500000.00000000"

        listed = call("GET", "debts").json()
        assert [item["id"] for item in listed] == [student["id"], debt]
        assert listed[1] == created
        assert call("GET", "debts", who="other").json() == []
        assert call("GET", "debts", who="newcomer").json() == [family]

        path = f"debts/{debt}"
        renamed = call(
            "PATCH", path, json={"name": "Synthetic study loan", "minimum_payment": "11000"}
        ).json()
        assert renamed["name"] == "Synthetic study loan"
        assert Decimal(renamed["minimum_payment"]) == 11000
        call("PATCH", path, 422, json={"minimum_payment": "-1"})
        call("PATCH", path, 422, json={"term_months": 12})
        call("PATCH", path, 404, "other", json={"name": "Taken"})
        call("PATCH", f"debts/{uuid4()}", 404, json={"name": "Missing"})

        rates = f"{path}/rates"
        call(
            "PUT",
            rates,
            422,
            json={"effective_from": str(originated - timedelta(days=1)), "annual_rate": "0.08"},
        )
        call("PUT", rates, 404, "other", json={"effective_from": str(today), "annual_rate": "0.08"})
        change_on = str(today - timedelta(days=30))
        call("PUT", rates, json={"effective_from": change_on, "annual_rate": "0.0875"})
        corrected = call("PUT", rates, json={"effective_from": change_on, "annual_rate": "0.09"})
        assert Decimal(corrected.json()["annual_rate"]) == Decimal("0.09")
        planned = call(
            "PUT",
            rates,
            json={"effective_from": str(today + timedelta(days=30)), "annual_rate": "0.1"},
        ).json()
        assert Decimal(planned["annual_rate"]) == Decimal("0.09")
        assert [
            (item["effective_from"], Decimal(item["annual_rate"])) for item in planned["rates"]
        ] == [
            (str(originated), Decimal("0.095")),
            (change_on, Decimal("0.09")),
            (str(today + timedelta(days=30)), Decimal("0.1")),
        ]

        schedule = {
            "debt_id": debt,
            "filename": "synthetic.csv",
            "csv_text": (
                "due_date,currency,emi,principal,interest\n"
                f"{today},INR,11000,7000,4000\n"
                f"{today + timedelta(days=31)},INR,11000,7100,3900\n"
                "TOTAL,INR,22000,14100,7900\n"
            ),
        }
        preview = call("POST", "loan-schedule-imports/preview", json=schedule).json()
        assert not preview["errors"] and len(preview["rows"]) == 2
        confirm = {**schedule, "fingerprint": preview["fingerprint"]}
        assert call("POST", "loan-schedule-imports/confirm", json=confirm).json() == 2

        closed = call("PATCH", path, json={"closed": True}).json()
        assert closed["closed_on"] == str(today)
        assert [item["id"] for item in call("GET", "debts").json()] == [student["id"]]
        everything = call("GET", "debts", params={"include_closed": "true"}).json()
        assert [item["closed_on"] for item in everything] == [None, str(today)]
        call("POST", "loan-schedule-imports/preview", 404, json=schedule)
        call("PUT", rates, 422, json={"effective_from": str(today), "annual_rate": "0.08"})
        with engine.begin() as db:
            kept = db.execute(
                text("SELECT count(*) FROM paisa360.amortization_schedules WHERE debt_id = :id"),
                {"id": debt},
            ).scalar_one()
        assert kept == 1
        reopened = call("PATCH", path, json={"closed": False}).json()
        assert reopened["closed_on"] is None
        assert len(call("GET", "debts").json()) == 2

        with engine.begin() as db:
            actions = db.execute(
                text("""
                    SELECT action FROM paisa360.audit_logs
                    WHERE entity_type = 'debt' AND entity_id = :id AND actor_id = :owner
                    ORDER BY recorded_at, action
                """),
                {"id": debt, "owner": owner},
            ).scalars()
            assert sorted(actions) == sorted(
                ["create", "rename", "minimum_payment", "rate", "rate", "rate", "close", "reopen"]
            )
    engine.dispose()
    print("PASS PFA1-126 debt creation, validation, linked liabilities and owner isolation")
    print("PASS PFA1-126 rate changes, closing, reopening and schedule import for a created debt")


if __name__ == "__main__":
    main()
