"""Check the account list against synthetic PostgreSQL data (PFA1-118)."""

import asyncio
import os
import re
from datetime import UTC, datetime
from decimal import Decimal
from secrets import token_hex
from typing import Any, cast
from uuid import UUID, uuid4

import httpx
from check_migrations import runtime_url
from fastapi import Request
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection, make_url

from paisa360_api.dependencies import ApiDependencies
from paisa360_api.main import create_app, database_lifespan


def connection(db: Connection, owner: UUID, institution: UUID, state: str, reference: str) -> UUID:
    return cast(
        UUID,
        db.execute(
            text("""
                INSERT INTO paisa360.provider_connections
                    (owner_id, institution_id, provider, provider_environment, external_id,
                     credential_ref, plaid_repair_required, disconnected_at)
                VALUES (:owner, :institution, 'plaid', 'sandbox', :external, :reference,
                        :repair, CASE WHEN :disconnected THEN now() END)
                RETURNING id
            """),
            {
                "owner": owner,
                "institution": institution,
                "external": f"item-{uuid4()}",
                "reference": reference,
                "repair": state == "repair_required",
                "disconnected": state == "disconnected",
            },
        ).scalar_one(),
    )


def linked(db: Connection, owner: UUID, link: UUID, name: str, kind: str | None) -> UUID:
    return cast(
        UUID,
        db.execute(
            text("""
                INSERT INTO paisa360.accounts
                    (owner_id, connection_id, external_id, name, currency, linked_kind)
                VALUES (:owner, :link, :external, :name, 'USD', :kind)
                RETURNING id
            """),
            {
                "owner": owner,
                "link": link,
                "external": f"acct-{uuid4()}",
                "name": name,
                "kind": kind,
            },
        ).scalar_one(),
    )


def report(db: Connection, owner: UUID, account: UUID, amount: str, source: str, age: str) -> None:
    db.execute(
        text("""
            INSERT INTO paisa360.balance_snapshots
                (owner_id, account_id, currency, balance, source, effective_at)
            VALUES (:owner, :account, 'USD', :amount, :source, now() - CAST(:age AS interval))
        """),
        {"owner": owner, "account": account, "amount": amount, "source": source, "age": age},
    )


def main() -> None:
    url = make_url(os.environ["MIGRATION_DATABASE_URL"])
    if url.database != "paisa360_migration_test":
        raise ValueError("Use the disposable paisa360_migration_test database.")
    os.environ["DATABASE_URL"] = runtime_url(os.environ["MIGRATION_DATABASE_URL"])
    engine = create_engine(url.set(drivername="postgresql+psycopg"), hide_parameters=True)
    owner, other = uuid4(), uuid4()
    # A random provider reference per run. The API must never return it.
    reference = f"synthetic-{token_hex(8)}"
    with engine.begin() as db:
        for user in (owner, other):
            db.execute(text("INSERT INTO auth.users (id) VALUES (:id)"), {"id": user})
            db.execute(
                text("INSERT INTO paisa360.users (id) VALUES (:id) ON CONFLICT DO NOTHING"),
                {"id": user},
            )
        institution = db.execute(
            text("""
                INSERT INTO paisa360.institutions (provider, external_id, name)
                VALUES ('plaid', :external, 'Synthetic Bank') RETURNING id
            """),
            {"external": f"ins-{uuid4()}"},
        ).scalar_one()
        connected = connection(db, owner, institution, "connected", reference)
        repair = connection(db, owner, institution, "repair_required", reference)
        gone = connection(db, owner, institution, "disconnected", reference)
        fresh = linked(db, owner, connected, "Plaid checking", "asset")
        report(db, owner, fresh, "1234.56", "plaid", "1 hour")
        cached = linked(db, owner, connected, "Plaid card", "liability")
        report(db, owner, cached, "75.00", "plaid_cached", "1 minute")
        old = linked(db, owner, repair, "Plaid savings", "asset")
        report(db, owner, old, "10.00", "plaid", "4 days")
        report(db, owner, old, "20.00", "plaid", "3 days")
        missing = linked(db, owner, gone, "Plaid brokerage", None)
        foreign = db.execute(
            text("""
                INSERT INTO paisa360.accounts (owner_id, name, currency)
                VALUES (:other, 'Other owner checking', 'USD') RETURNING id
            """),
            {"other": other},
        ).scalar_one()

    async def resolve(request: Request) -> UUID | None:
        return {"owner": owner, "other": other}.get(request.headers.get("Authorization", ""))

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
            if status == 200:
                assert response.headers.get("Cache-Control") == "private, no-store"
            return cast(httpx.Response, response)

        def manual(name: str, kind: str, amount: str) -> str:
            body = {
                "name": name,
                "kind": kind,
                "opening_balance": amount,
                "opened_on": str(datetime.now(UTC).date()),
                "currency": "USD",
            }
            return str(call("POST", "manual-accounts", 201, json=body).json()["id"])

        checking = manual("Manual checking", "asset", "500")
        card = manual("Manual card", "liability", "100")
        archived = manual("Manual savings", "asset", "50")
        call("PATCH", f"manual-accounts/{archived}", json={"archived": True})

        assert client.get("accounts").status_code == 401
        response = call("GET", "accounts")
        listed = {row["id"]: row for row in response.json()}
        expected = {checking, card, *(str(i) for i in (fresh, cached, old, missing))}
        assert set(listed) == expected, sorted(row["name"] for row in listed.values())
        for private in (str(owner), str(other), str(foreign), reference):
            assert private not in response.text, private
        assert all("owner_id" not in row for row in listed.values())

        def check(account: object, **expected: object) -> None:
            row = listed[str(account)]
            balance = row["balance"]
            actual = {
                **{key: row[key] for key in expected if key in row},
                **{key: balance[key] for key in expected if key not in row and key != "amount"},
            }
            if "amount" in expected:
                actual["amount"] = None if balance["amount"] is None else Decimal(balance["amount"])
            assert actual == expected, (row["name"], actual, expected)

        none: dict[str, object] = {
            "institution": None,
            "connection_id": None,
            "connection_status": None,
        }
        check(checking, source="manual", kind="asset", amount=Decimal(500), status="fresh", **none)
        check(card, source="manual", kind="liability", amount=Decimal(100), status="fresh", **none)
        assert listed[checking]["balance"]["source"] == "ledger"
        assert listed[checking]["balance"]["effective_at"] is None
        bank = {"source": "plaid", "institution": "Synthetic Bank"}
        check(fresh, **bank, kind="asset", connection_status="connected", status="fresh")
        check(fresh, amount=Decimal("1234.56"))
        assert listed[str(fresh)]["balance"]["source"] == "plaid"
        check(cached, **bank, kind="liability", status="stale", amount=Decimal(75))
        check(old, **bank, connection_status="repair_required", status="stale", amount=Decimal(20))
        check(missing, **bank, kind=None, connection_status="disconnected", status="missing")
        check(missing, amount=None)
        assert listed[str(missing)]["balance"]["effective_at"] is None
        assert listed[str(fresh)]["connection_id"] == str(connected)

        with_archived = call("GET", "accounts", params={"include_archived": "true"}).json()
        restored = {row["id"]: row for row in with_archived}
        assert set(restored) == expected | {archived}
        assert restored[archived]["archived_on"] == str(datetime.now(UTC).date())

        pages, after = [], None
        while True:
            params = {"limit": 2, **({"after": after} if after else {})}
            page = call("GET", "accounts", params=params).json()
            if not page:
                break
            assert len(page) <= 2
            pages += [row["id"] for row in page]
            after = page[-1]["id"]
        assert pages == sorted(expected, key=UUID), pages
        call("GET", "accounts", 422, params={"limit": 101})

        assert call("GET", f"accounts/{checking}").json() == listed[checking]
        assert call("GET", f"accounts/{archived}").json()["archived_on"] is not None
        call("GET", f"accounts/{checking}", 404, who="other")
        call("GET", f"accounts/{foreign}", 404)

        call("PATCH", f"accounts/{checking}", 404, who="other", json={"name": "Wrong owner"})
        call("PATCH", f"accounts/{checking}", 422, json={"name": " "})
        renamed = call("PATCH", f"accounts/{checking}", json={"name": "Everyday checking"}).json()
        assert renamed["name"] == "Everyday checking" and renamed["source"] == "manual"
        assert Decimal(renamed["balance"]["amount"]) == 500
        assert call("GET", f"manual-accounts/{checking}").json()["name"] == "Everyday checking"

        # PFA1-132: balances that sum to zero, or are reported as zero, are fixed-point.
        wallet = manual("Manual wallet", "asset", "30")
        spend = {
            "account_id": wallet,
            "effective_date": str(datetime.now(UTC).date()),
            "kind": "expense",
            "amount": "30",
            "merchant": "Synthetic shop",
        }
        call("POST", "transactions", 201, json=spend)
        with engine.begin() as db:
            paid_off = linked(db, owner, connected, "Plaid paid-off card", "liability")
            report(db, owner, paid_off, "0", "plaid", "1 hour")
        assert call("GET", f"manual-accounts/{wallet}").json()["balance"] == "0.00000000"
        assert call("GET", f"accounts/{wallet}").json()["balance"]["amount"] == "0.00000000"
        zero_card = call("GET", f"accounts/{paid_off}").json()["balance"]["amount"]
        assert zero_card == "0.00000000", zero_card
        exponent = re.compile(r'"-?\d+(?:\.\d+)?[eE][+-]?\d+"')
        for path in ("accounts", "manual-accounts", "transactions/summary"):
            text_body = call("GET", path).text
            assert not exponent.search(text_body), (path, exponent.search(text_body))

    with engine.begin() as db:
        ledger = db.execute(
            text("SELECT name FROM paisa360.ledger_accounts WHERE account_id = :id"),
            {"id": UUID(checking)},
        ).scalar_one()
        assert ledger == "Everyday checking", ledger
        other_name = db.execute(
            text("SELECT name FROM paisa360.accounts WHERE id = :id"), {"id": foreign}
        ).scalar_one()
        assert other_name == "Other owner checking"
    engine.dispose()
    print(
        "PASS account list: manual and Plaid accounts with source, institution, connection "
        "status and latest balance; stale and missing balances marked; archived accounts "
        "excluded by default; pagination, owner scope and rename verified; zero balances "
        "sent in fixed-point notation"
    )


if __name__ == "__main__":
    main()
