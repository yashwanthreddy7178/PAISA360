"""Exercise PFA1-62 through PFA1-69 against synthetic PostgreSQL data."""

import asyncio
import os
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any, cast
from uuid import UUID, uuid4

import httpx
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
    os.environ["DATABASE_URL"] = url.render_as_string(hide_password=False)
    engine = create_engine(url.set(drivername="postgresql+psycopg"), hide_parameters=True)
    owner, other = uuid4(), uuid4()
    with engine.begin() as connection:
        connection.execute(
            text("INSERT INTO auth.users VALUES (:owner), (:other)"),
            {"owner": owner, "other": other},
        )

    async def resolve(request: Request) -> UUID | None:
        return {"owner": owner, "other": other}.get(request.headers.get("Authorization", ""))

    application = create_app(dependencies=ApiDependencies(resolve_owner=resolve))
    application.router.lifespan_context = database_lifespan
    today = datetime.now(UTC).date()
    start = today - timedelta(days=100)
    with TestClient(
        application,
        base_url="http://testserver/api/v1",
        backend_options={"loop_factory": asyncio.SelectorEventLoop},
    ) as client:

        def call(method: str, path: str, status: int = 200, **kwargs: Any) -> httpx.Response:
            response = client.request(method, path, headers={"Authorization": "owner"}, **kwargs)
            assert response.status_code == status, (path, response.status_code, response.text)
            assert response.headers.get("Cache-Control") == "private, no-store" or status >= 400
            return cast(httpx.Response, response)

        def manual(name: str, kind: str, amount: str, currency: str = "USD") -> str:
            return str(
                call(
                    "POST",
                    "manual-accounts",
                    201,
                    json={
                        "name": name,
                        "kind": kind,
                        "opening_balance": amount,
                        "opened_on": str(start),
                        "currency": currency,
                    },
                ).json()["id"]
            )

        account = manual("Synthetic checking", "asset", "500")
        card = manual("Synthetic credit card", "liability", "100")
        call(
            "POST",
            "manual-accounts",
            422,
            json={
                "name": "Unsupported",
                "kind": "asset",
                "opening_balance": "5",
                "opened_on": str(start),
                "currency": "EUR",
            },
        )
        assert client.get(f"manual-accounts/{account}").status_code == 401
        assert (
            client.get(f"manual-accounts/{account}", headers={"Authorization": "other"}).status_code
            == 404
        )
        archived = call(
            "PATCH",
            f"manual-accounts/{account}",
            json={
                "name": "Renamed checking",
                "archived": True,
            },
        ).json()
        assert archived["archived_on"] == str(today) and Decimal(archived["balance"]) == 500
        assert archived["opened_on"] == str(start)
        call("PATCH", f"manual-accounts/{account}", json={"archived": False})

        first, second = [
            call("POST", "categories", 201, json={"name": label, "kind": "expense"}).json()["id"]
            for label in ("Subscription", "Miscellaneous")
        ]
        for category, priority in ((second, 0), (first, 10)):
            call(
                "POST",
                "category-rules",
                201,
                json={
                    "merchant": " Synthetic   Service ",
                    "category_id": category,
                    "effective_from": str(start),
                    "priority": priority,
                },
            )

        def expense(day: date, amount: str, merchant: str = "Synthetic Service") -> dict[str, Any]:
            return dict(
                call(
                    "POST",
                    "transactions",
                    201,
                    json={
                        "account_id": account,
                        "effective_date": str(day),
                        "kind": "expense",
                        "amount": amount,
                        "merchant": merchant,
                    },
                ).json()
            )

        tx = None
        for days in (65, 35, 5):
            tx = expense(today - timedelta(days=days), "20")
            assert tx["category_id"] == first
        assert tx is not None
        path = f"transactions/{tx['id']}"
        override = call("PUT", f"{path}/category", json={"category_id": second}).json()
        assert override["category_overridden"] and override["category_id"] == second
        allocations = [
            {"category_id": first, "amount": "12"},
            {"category_id": second, "amount": "8"},
        ]
        call("PUT", f"{path}/splits", json={"allocations": allocations})
        call("PUT", f"{path}/splits", 422, json={"allocations": allocations[:1]})
        stored = call("GET", f"{path}/splits").json()["allocations"]
        assert {item["category_id"]: Decimal(item["amount"]) for item in stored} == {
            first: Decimal(12),
            second: Decimal(8),
        }

        report_query = {"start": str(start), "end": str(today + timedelta(days=1))}
        report = call("GET", "reports/financial", params=report_query).json()
        assert Decimal(report["expenses"]) == 60
        assert Decimal(report["closing_net_worth"]["net_worth"]) == 340
        payroll = {
            "account_id": account,
            "period_start": str(start),
            "period_end": str(today),
            "expected_on": str(today),
            "gross": "100",
            "deductions": [{"name": "Tax", "amount": "25"}],
            "net": "75",
        }
        call("POST", "payroll", 422, json={**payroll, "net": "76"})
        payroll_id = call("POST", "payroll", 201, json=payroll).json()["id"]
        pending = call("GET", "reports/financial", params=report_query).json()
        assert Decimal(pending["expected_payroll"]["USD"]) == 75 and Decimal(pending["income"]) == 0
        for _ in range(2):
            call("PUT", f"payroll/{payroll_id}/receipt", json={"received_on": str(today)})
        assert Decimal(call("GET", "reports/financial", params=report_query).json()["income"]) == 75

        target_month = (today.replace(day=1) - timedelta(days=1)).replace(day=1)
        previous_day = target_month - timedelta(days=1)
        expense(previous_day, "10", "Synthetic boundary")
        current = expense(target_month, "7", "Synthetic boundary")
        call("PUT", f"transactions/{current['id']}/category", json={"category_id": second})
        with engine.begin() as connection:
            connection.execute(
                text("""
                    INSERT INTO paisa360.transactions
                        (owner_id, account_id, destination_account_id, effective_date, currency, amount, kind)
                    VALUES (:owner, :account, :card, :day, 'USD', 30, 'transfer')
                """),
                {"owner": owner, "account": account, "card": card, "day": target_month},
            )
        for month in (previous_day.replace(day=1), target_month):
            call(
                "PUT",
                "budgets",
                json={
                    "category_id": second,
                    "month": str(month),
                    "currency": "USD",
                    "planned": "100",
                    "rollover": True,
                },
            )
        budgets = call("GET", "budgets", params={"month": str(target_month)}).json()
        expected = Decimal(7)
        if (today - timedelta(days=5)).replace(day=1) == target_month:
            expected += 8
        assert Decimal(budgets[0]["actual"]) == expected
        assert Decimal(budgets[0]["carried"]) > 0

        [suggestion] = call("GET", "recurring-expenses/suggestions").json()
        review = {"account_id": account, "merchant": suggestion["merchant"]}
        call("PUT", "recurring-expenses/decision", json={**review, "dismissed": True})
        assert call("GET", "recurring-expenses/suggestions").json() == []
        for _ in range(2):
            call("PUT", "recurring-expenses/decision", json={**review, "dismissed": False})
        dashboard = call("GET", "dashboard").json()
        assert len(dashboard["upcoming_bills"]) == 1

        rupees = manual("Synthetic rupee account", "asset", "50", "INR")
        missing = call("GET", "reports/financial", params=report_query).json()
        assert not missing["closing_net_worth"]["complete"]
        with engine.begin() as connection:
            connection.execute(
                text("""
                    INSERT INTO paisa360.fx_rates
                        (base_currency, quote_currency, source, effective_at, rate)
                    VALUES ('INR', 'USD', :source, :historical, 0.02),
                           ('INR', 'USD', :source, :future, 0.5)
                """),
                {
                    "source": f"synthetic-{owner}",
                    "historical": str(start),
                    "future": str(today + timedelta(days=2)),
                },
            )
        valued = call("GET", "reports/financial", params=report_query).json()["closing_net_worth"]
        assert valued["complete"]
        line = next(item for item in valued["accounts"] if item["account_id"] == rupees)
        assert Decimal(line["valued_amount"]) == 1 and Decimal(line["fx"]["rate"]) == Decimal(
            "0.02"
        )
        csv = call("GET", "reports/financial", params={**report_query, "format": "csv"})
        assert "Synthetic rupee account" in csv.text and "end_exclusive" in csv.text
        isolated = client.get(
            "reports/financial", params=report_query, headers={"Authorization": "other"}
        )
        assert (
            isolated.status_code == 200 and isolated.json()["closing_net_worth"]["accounts"] == []
        )
        assert line["status"] == "stale"

        day = today - timedelta(days=7)
        statement = {
            "account_id": rupees,
            "filename": "synthetic.csv",
            "csv_text": f"date,amount,currency,kind,merchant\n{day},5,INR,expense,Synthetic\n",
        }
        before_preview = call("GET", "reports/financial", params=report_query).json()
        preview = call("POST", "statement-imports/preview", json=statement).json()
        assert not preview["errors"] and not preview["duplicate"]
        staged = call("GET", "reports/financial", params=report_query).json()
        assert staged["expenses"] == before_preview["expenses"]
        confirm = {**statement, "fingerprint": preview["fingerprint"]}
        assert call("POST", "statement-imports/confirm", json=confirm).json() == 1
        assert call("POST", "statement-imports/confirm", json=confirm).json() == 0
        assert (
            client.post(
                "statement-imports/confirm", json=confirm, headers={"Authorization": "other"}
            ).status_code
            == 404
        )
        imported = call("GET", "reports/financial", params=report_query).json()
        assert Decimal(imported["expenses"]) - Decimal(staged["expenses"]) == Decimal("0.10")

        manual_quote = {
            "base_currency": "INR",
            "quote_currency": "USD",
            "rate": "0.03",
            "effective_at": f"{day}T00:00:00Z",
        }
        assert (
            call("POST", "fx-rates/manual", json=manual_quote).json()["rate"]["source"] == "manual"
        )
        call("POST", "fx-rates/manual", 409, json={**manual_quote, "rate": "0.04"})
        revalued = call("GET", "reports/financial", params=report_query).json()
        assert revalued["expenses"] == imported["expenses"]
        rupee_line = next(
            item
            for item in revalued["closing_net_worth"]["accounts"]
            if item["account_id"] == rupees
        )
        assert Decimal(rupee_line["valued_amount"]) == Decimal("1.35")

        debt = uuid4()
        with engine.begin() as connection:
            connection.execute(
                text("""
                    INSERT INTO paisa360.debts
                        (id, owner_id, name, currency, original_principal, minimum_payment, term_months, originated_on)
                    VALUES (:debt, :owner, 'Synthetic education loan', 'INR', 75, 100, 1, :day)
                """),
                {"debt": debt, "owner": owner, "day": start},
            )
        schedule = {
            "debt_id": str(debt),
            "filename": "synthetic.csv",
            "csv_text": (
                "due_date,currency,emi,principal,interest\n"
                f"{today},INR,100,75,25\nTOTAL,INR,100,75,25\n"
            ),
        }
        staged_schedule = call("POST", "loan-schedule-imports/preview", json=schedule).json()
        assert not staged_schedule["errors"] and not staged_schedule["duplicate"]
        schedule["fingerprint"] = staged_schedule["fingerprint"]
        assert call("POST", "loan-schedule-imports/confirm", json=schedule).json() == 1
        assert call("POST", "loan-schedule-imports/confirm", json=schedule).json() == 0
    engine.dispose()
    print("PASS PFA1-62 through PFA1-69 synthetic API and ledger integration")
    print("PASS PFA1-77 through PFA1-82 synthetic FX and import integration")


if __name__ == "__main__":
    main()
