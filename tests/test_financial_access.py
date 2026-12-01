"""TC-SEC-001 and TC-SEC-002 against a migrated, disposable PostgreSQL database."""

import asyncio
import csv
import io
import os
import unittest
from pathlib import Path
from tempfile import mkstemp
from unittest.mock import patch
from uuid import UUID, uuid4

import psycopg
from fastapi.testclient import TestClient

from paisa360_api.auth import SESSION_SECONDS, OwnerAuth
from paisa360_api.main import create_app

TEST_DSN = os.getenv("PAISA360_TEST_DATABASE_URL")


@unittest.skipUnless(TEST_DSN, "Requires disposable PostgreSQL with Paisa360 migrations")
class FinancialAccessTest(unittest.TestCase):
    def client(self, owner_id: UUID) -> tuple[TestClient, dict[str, str], OwnerAuth]:
        descriptor, path = mkstemp(suffix=".sqlite3")
        os.close(descriptor)
        self.addCleanup(Path(path).unlink)
        auth = OwnerAuth("https://supabase.example.test", "synthetic-key", owner_id, path)
        with patch.object(OwnerAuth, "from_env", return_value=auth):
            app = create_app()
        client = self.enterContext(
            TestClient(app, backend_options={"loop_factory": asyncio.SelectorEventLoop})
        )
        return client, {"Authorization": f"Bearer {auth.issue(None).token}"}, auth

    def test_owner_scope_and_private_exports(self) -> None:
        assert TEST_DSN is not None
        self.enterContext(patch.dict(os.environ, {"DATABASE_URL": TEST_DSN}))
        owner_id, other_id, account_id, other_account_id = (uuid4() for _ in range(4))
        with psycopg.connect(TEST_DSN) as connection, connection.cursor() as cursor:
            for user_id in (owner_id, other_id):
                cursor.execute("INSERT INTO auth.users (id) VALUES (%s)", (user_id,))
                cursor.execute("INSERT INTO paisa360.users (id) VALUES (%s)", (user_id,))
            account_sql = """
                INSERT INTO paisa360.accounts (id, owner_id, name, currency)
                VALUES (%s, %s, %s, 'USD')
            """
            cursor.execute(account_sql, (account_id, owner_id, "Owner checking"))
            cursor.execute(account_sql, (other_account_id, other_id, "Other checking"))
            cursor.execute(
                """INSERT INTO paisa360.balance_snapshots
                   (owner_id, account_id, currency, balance, source, effective_at)
                   VALUES (%s, %s, 'USD', -120.12345678, 'statement', now())""",
                (owner_id, account_id),
            )
            cursor.execute(
                """INSERT INTO paisa360.institutions (provider, external_id, name)
                   VALUES ('plaid', %s, 'Synthetic bank') RETURNING id""",
                (str(uuid4()),),
            )
            institution = cursor.fetchone()
            assert institution is not None
            cursor.execute(
                """INSERT INTO paisa360.provider_connections
                   (institution_id, owner_id, provider, provider_environment, external_id, credential_ref)
                   VALUES (%s, %s, 'plaid', 'sandbox', %s, 'synthetic-provider-credential')""",
                (institution[0], owner_id, str(uuid4())),
            )
            import_sql = """
                INSERT INTO paisa360.imports (owner_id, account_id, content_fingerprint, status)
                VALUES (%s, %s, 'synthetic-content-fingerprint', 'completed')
            """
            cursor.execute(import_sql, (owner_id, account_id))
            with self.assertRaises(psycopg.errors.ForeignKeyViolation), connection.transaction():
                cursor.execute(import_sql, (other_id, account_id))

        owner, headers, auth = self.client(owner_id)
        other, other_headers, _ = self.client(other_id)
        account = f"/api/v1/accounts/{account_id}"
        export = "/api/v1/exports/financial"

        self.assertEqual(owner.get(account, headers=headers).status_code, 200)
        self.assertEqual(other.get(account, headers=other_headers).status_code, 404)
        wrong = other.patch(account, headers=other_headers, json={"name": "Wrong owner"})
        self.assertEqual(wrong.status_code, 404)
        self.assertEqual(owner.get(account, headers=headers).json()["name"], "Owner checking")
        collection = other.get("/api/v1/accounts", headers=other_headers).json()
        self.assertEqual([row["id"] for row in collection], [str(other_account_id)])

        update = owner.patch(account, headers=headers, json={"name": "=1+1"})
        self.assertEqual(update.status_code, 200)
        self.assertEqual(update.json()["name"], "=1+1")
        self.assertEqual(owner.get(export).status_code, 401)
        response = owner.get(export, headers=headers)
        self.assertEqual(response.status_code, 200)
        self.assertIn("attachment", response.headers["content-disposition"])
        self.assertEqual(response.headers["cache-control"], "private, no-store")
        data = response.json()
        self.assertEqual(data["schema_version"], 1)
        self.assertTrue(data["exported_at"])
        self.assertEqual(data["records"]["accounts"][0]["id"], str(account_id))
        self.assertEqual(data["records"]["balance_snapshots"][0]["balance"], "-120.12345678")
        self.assertEqual(data["records"]["balance_snapshots"][0]["source"], "statement")
        self.assertEqual(len(data["records"]["imports"]), 1)
        for collection, endpoint in (
            ("imports", "imports"),
            ("provider_connections", "connections"),
        ):
            record_id = data["records"][collection][0]["id"]
            url = f"/api/v1/{endpoint}/{record_id}"
            self.assertEqual(owner.get(url, headers=headers).status_code, 200)
            self.assertEqual(other.get(url, headers=other_headers).status_code, 404)

        spreadsheet = owner.get(export, params={"format": "csv"}, headers=headers)
        self.assertEqual(spreadsheet.status_code, 200)
        rows = {row["record_type"]: row for row in csv.DictReader(io.StringIO(spreadsheet.text))}
        self.assertEqual(rows["accounts"]["name"], "'=1+1")
        self.assertEqual(rows["balance_snapshots"]["balance"], "-120.12345678")
        for download in (response, spreadsheet):
            for private in (
                str(other_account_id),
                "synthetic-provider-credential",
                "synthetic-content-fingerprint",
                headers["Authorization"].split()[1],
            ):
                self.assertNotIn(private, download.text)
        with patch("paisa360_api.auth.time.time", return_value=1_800_000_000):
            expired = auth.issue(None).token
        with patch("paisa360_api.auth.time.time", return_value=1_800_000_000 + SESSION_SECONDS):
            self.assertEqual(
                owner.get(export, headers={"Authorization": f"Bearer {expired}"}).status_code, 401
            )
        auth.revoke(headers["Authorization"].split()[1])
        self.assertEqual(owner.get(export, headers=headers).status_code, 401)
