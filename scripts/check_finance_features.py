"""Exercise finance features against synthetic PostgreSQL data."""

import asyncio
import os
from datetime import UTC, date, datetime, timedelta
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
        # PFA1-129: setting the same category, month and currency again changes the
        # target instead of adding a second one.
        changed = {
            "category_id": second,
            "month": str(target_month),
            "currency": "USD",
            "planned": "150",
            "rollover": False,
        }
        call("PUT", "budgets", json=changed)
        [revised] = call("GET", "budgets", params={"month": str(target_month)}).json()
        assert Decimal(revised["planned"]) == 150 and revised["rollover"] is False
        assert Decimal(revised["carried"]) == 0 and Decimal(revised["actual"]) == expected
        call("PUT", "budgets", 422, json={**changed, "category_id": first, "month": "x"})
        income_category = call(
            "POST", "categories", 201, json={"name": "Synthetic bonus", "kind": "income"}
        ).json()["id"]
        call("PUT", "budgets", 422, json={**changed, "category_id": income_category})

        [suggestion] = call("GET", "recurring-expenses/suggestions").json()
        review = {"account_id": account, "merchant": suggestion["merchant"]}
        call("PUT", "recurring-expenses/decision", json={**review, "dismissed": True})
        assert call("GET", "recurring-expenses/suggestions").json() == []
        for _ in range(2):
            call("PUT", "recurring-expenses/decision", json={**review, "dismissed": False})
        dashboard = call("GET", "dashboard").json()
        assert len(dashboard["upcoming_bills"]) == 1

        unconverted = call(
            "POST",
            "holdings",
            201,
            json={
                "instrument_key": "Synthetic rupee holding",
                "quantity": "1",
                "acquisition_cost": "10",
                "currency": "INR",
                "asset_class": "Equity",
                "country": "IN",
                "unit_price": "12",
                "price_as_of": f"{start}T00:00:00Z",
            },
        ).json()
        missing_fx = call("GET", "portfolio/allocation").json()
        assert missing_fx["missing_fx"] == [unconverted["id"]]
        assert missing_fx["status"] == "incomplete" and missing_fx["by_currency"] == []
        call("DELETE", f"holdings/{unconverted['id']}", 204)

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

        debt = call(
            "POST",
            "debts",
            201,
            json={
                "name": "Synthetic education loan",
                "currency": "INR",
                "original_principal": "75",
                "minimum_payment": "100",
                "term_months": 1,
                "originated_on": str(start),
                "annual_rate": "0",
            },
        ).json()["id"]
        assert [
            (item["id"], item["name"], item["currency"]) for item in call("GET", "debts").json()
        ] == [(debt, "Synthetic education loan", "INR")]
        others = client.get("debts", headers={"Authorization": "other"})
        assert others.status_code == 200 and others.json() == []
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
        position = {
            "instrument_key": "Synthetic index fund",
            "quantity": "0.125",
            "acquisition_cost": "1.234567890123",
            "currency": "USD",
            "asset_class": "Equity",
            "country": "US",
        }
        created = call("POST", "holdings", 201, json=position).json()
        assert created["market_value"] is None and created["price_source"] is None
        incomplete = call("GET", "portfolio/allocation").json()
        assert incomplete["missing_prices"] == [created["id"]]
        assert incomplete["status"] == "incomplete" and incomplete["by_asset_class"] == []
        path = f"holdings/{created['id']}"
        other_owner = {"Authorization": "other"}
        assert client.get("holdings", headers=other_owner).json() == []
        assert client.put(path, json=position, headers=other_owner).status_code == 404
        assert client.delete(path, headers=other_owner).status_code == 404
        priced = {**position, "unit_price": "10.125", "price_as_of": f"{day}T00:00:00Z"}
        changed = call("PUT", path, json=priced).json()
        assert changed["price_source"] == "manual"
        assert Decimal(changed["market_value"]) == Decimal("1.265625")
        saved = call("GET", "holdings").json()[0]
        assert Decimal(saved["acquisition_cost"]) == Decimal(position["acquisition_cost"])
        assert Decimal(saved["market_value"]) == Decimal("1.265625")
        foreign = call(
            "POST",
            "holdings",
            201,
            json={**priced, "currency": "INR", "country": "IN", "asset_class": "Fixed income"},
        ).json()
        allocation = call("GET", "portfolio/allocation").json()
        assert allocation["status"] == "complete"
        for key in ("by_asset_class", "by_country", "by_currency"):
            assert sum(Decimal(group["percentage"]) for group in allocation[key]) == 100
        source = next(item for item in allocation["sources"] if item["holding_id"] == foreign["id"])
        assert source["fx_source"] == "manual"
        call("DELETE", f"holdings/{foreign['id']}", 204)
        call("DELETE", path, 204)
        assert call("GET", "holdings").json() == []

        call(
            "POST",
            "holdings",
            201,
            json={
                **priced,
                "quantity": "10",
                "acquisition_cost": "80",
                "unit_price": "10",
                "price_as_of": f"{start}T00:00:00Z",
            },
        )
        activity = {"occurred_on": str(day), "currency": "USD"}
        for kind, amount, cost in (
            ("sale", "60", "50"),
            ("dividend", "5", None),
            ("contribution", "25", None),
        ):
            call(
                "POST",
                "portfolio/activity",
                201,
                json={**activity, "kind": kind, "amount": amount, "disposed_cost": cost},
            )
        returns = call("GET", "portfolio/returns").json()
        for key, expected_return in {
            "cost_basis": "80",
            "market_value": "100",
            "unrealized_gain": "20",
            "realized_gain": "10",
            "dividends": "5",
            "contributions": "25",
            "simple_gain": "35",
            "simple_return_percent": "26.92",
        }.items():
            assert Decimal(returns[key]) == Decimal(expected_return)
        assert returns["positions"][0]["price_status"] == "stale"
        assert returns["time_weighted_return_percent"] is None
        assert client.get("portfolio/returns", headers=other_owner).json()["activity"] == []

        goal_payload = {
            "name": "Synthetic emergency fund",
            "kind": "emergency_fund",
            "currency": "USD",
            "target_amount": "300",
            "target_on": str(today + timedelta(days=90)),
            "monthly_assumption": "100",
        }
        goal = call("POST", "goals", 201, json=goal_payload).json()
        goal_path = f"goals/{goal['id']}/contributions"
        contribution = {"occurred_on": str(day), "amount": "125"}
        call("POST", "goals", 422, json={**goal_payload, "target_on": str(day)})
        call("POST", goal_path, 422, json={**contribution, "amount": "0"})
        assert client.post(goal_path, headers=other_owner, json=contribution).status_code == 404
        call("POST", goal_path, 201, json=contribution)
        progress = call("GET", "goals").json()[0]
        assert Decimal(progress["contributed"]) == 125
        assert Decimal(progress["progress_percent"]) == Decimal("41.67")
        assert progress["projected_on"] and progress["completed_on"] is None
        call("POST", goal_path, 201, json={"occurred_on": str(today), "amount": "175"})
        complete = call("GET", "goals").json()[0]
        assert complete["completed_on"] == str(today) and complete["projected_on"] is None
        assert client.get("goals", headers=other_owner).json() == []

        bill_payload = {
            "name": "Synthetic utility bill",
            "amount": "15.25",
            "currency": "USD",
            "first_due_on": str(day),
            "recurrence": "once",
            "time_zone": "America/Phoenix",
            "reminder_days": 3,
            "reminders_enabled": True,
        }
        call("POST", "bills", 422, json={**bill_payload, "time_zone": "Invalid/Zone"})
        bill = call("POST", "bills", 201, json=bill_payload).json()
        schedule = call("GET", "bills").json()
        assert Decimal(schedule["overdue_by_currency"]["USD"]) == Decimal("15.25")
        assert len(schedule["occurrences"]) == 1
        assert schedule["occurrences"][0]["status"] == "overdue"
        assert schedule["occurrences"][0]["reminder_active"]
        call("PUT", f"bills/{bill['id']}/reminders?enabled=false", 204)
        assert call("GET", "bills").json()["occurrences"][0]["reminder_on"] is None
        paid_path = f"bills/{bill['id']}/occurrences/{day}/paid"
        assert client.put(paid_path, headers=other_owner).status_code == 404
        call("PUT", paid_path, 204)
        call("PUT", paid_path, 204)
        settled = call("GET", "bills").json()
        assert settled["overdue_by_currency"] == {}
        assert len(settled["occurrences"]) == 1 and settled["occurrences"][0]["status"] == "paid"
        assert client.get("bills", headers=other_owner).json()["schedules"] == []
    engine.dispose()
    print("PASS PFA1-62 through PFA1-69 synthetic API and ledger integration")
    print("PASS PFA1-77 through PFA1-82 synthetic FX and import integration")
    print("PASS PFA1-83 synthetic manual holdings CRUD and owner isolation")
    print("PASS PFA1-84 mixed-currency allocation and incomplete valuation")
    print("PASS PFA1-85 golden cost basis, gains, stale price and activity isolation")
    print("PASS PFA1-86 goal progress, validation, completion and owner isolation")
    print("PASS PFA1-87 reminder preference, overdue impact and idempotent paid marker")


if __name__ == "__main__":
    main()
