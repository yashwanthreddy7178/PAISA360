"""Synthetic coverage for private sign-in and session revocation."""

import io
import json
import os
import sqlite3
import time
import unittest
from contextlib import closing
from email.message import Message
from pathlib import Path
from secrets import token_urlsafe
from tempfile import mkstemp
from unittest.mock import patch
from urllib.error import HTTPError
from uuid import UUID

from fastapi.testclient import TestClient

from paisa360_api.auth import SESSION_SECONDS, OwnerAuth, digest
from paisa360_api.dependencies import AuthenticatedOwner
from paisa360_api.main import create_app

OWNER = UUID("00000000-0000-4000-8000-000000000001")
AUTH_URL = "/api/v1/auth/session"
CREDENTIALS = {"email": "owner@example.test", "password": token_urlsafe(24)}


class OwnerAuthTest(unittest.TestCase):
    def setUp(self) -> None:
        descriptor, store = mkstemp(suffix=".sqlite3")
        os.close(descriptor)
        self.addCleanup(Path(store).unlink)
        auth = OwnerAuth("https://supabase.example.test", "synthetic-key", OWNER, store)
        self.enterContext(patch.object(OwnerAuth, "from_env", return_value=auth))
        app = create_app()

        @app.get("/private")
        async def private(owner: AuthenticatedOwner) -> UUID:
            return owner

        self.client = self.enterContext(TestClient(app))
        self.provider = self.enterContext(patch("paisa360_api.auth.urlopen"))

    def provider_user(self, owner: str, *, confirmed: bool = True) -> None:
        self.provider.return_value = io.BytesIO(
            json.dumps(
                {
                    "user": {
                        "id": owner,
                        "email_confirmed_at": "2026-01-01T00:00:00Z" if confirmed else None,
                    },
                    "access_token": token_urlsafe(24),
                    "refresh_token": token_urlsafe(24),
                }
            ).encode()
        )

    def sign_in(self) -> dict[str, str]:
        self.provider_user(str(OWNER))
        response = self.client.post(AUTH_URL, json=CREDENTIALS)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertCountEqual(response.json(), ["token", "expires_in"])
        self.assertEqual(response.json()["expires_in"], SESSION_SECONDS)
        return {"Authorization": f"Bearer {response.json()['token']}"}

    def test_only_provider_verified_configured_owner_signs_in(self) -> None:
        self.provider.side_effect = HTTPError(
            "", 400, "Invalid credentials", Message(), io.BytesIO()
        )
        response = self.client.post(AUTH_URL, json=CREDENTIALS)
        self.assertEqual(response.status_code, 401)
        self.assertNotIn(CREDENTIALS["password"], response.text)
        self.provider.side_effect = None

        for identity, confirmed in ((str(UUID(int=2)), True), (str(OWNER), False)):
            with self.subTest(identity=identity, confirmed=confirmed):
                self.provider_user(identity, confirmed=confirmed)
                self.assertEqual(self.client.post(AUTH_URL, json=CREDENTIALS).status_code, 401)

        self.assertEqual(self.client.post("/api/v1/auth/signup", json=CREDENTIALS).status_code, 404)
        self.assertEqual(self.client.get("/private").status_code, 401)
        headers = self.sign_in()
        self.assertEqual(self.client.get("/private", headers=headers).json(), str(OWNER))
        provider_request = self.provider.call_args.args[0]
        self.assertEqual(
            provider_request.full_url,
            "https://supabase.example.test/auth/v1/token?grant_type=password",
        )
        self.assertEqual(json.loads(provider_request.data), CREDENTIALS)

    def test_revoked_and_expired_sessions_are_denied(self) -> None:
        headers = self.sign_in()
        self.assertEqual(self.client.get(AUTH_URL, headers=headers).status_code, 204)
        self.assertEqual(self.client.delete(AUTH_URL, headers=headers).status_code, 204)
        self.assertEqual(self.client.get("/private", headers=headers).status_code, 401)

        with patch("paisa360_api.auth.time.time", return_value=1_800_000_000):
            headers = self.sign_in()
        with patch("paisa360_api.auth.time.time", return_value=1_800_000_000 + SESSION_SECONDS):
            self.assertEqual(self.client.get(AUTH_URL, headers=headers).status_code, 401)
            self.assertEqual(self.client.get("/private", headers=headers).status_code, 401)


class SessionStorageTest(unittest.TestCase):
    def test_existing_local_file_remains_readable_and_revocable(self) -> None:
        descriptor, store = mkstemp(suffix=".sqlite3")
        os.close(descriptor)
        self.addCleanup(Path(store).unlink)
        token = token_urlsafe(32)
        with closing(sqlite3.connect(store)) as conn, conn:
            conn.execute(
                "CREATE TABLE owner_sessions (digest TEXT PRIMARY KEY, owner TEXT NOT NULL,"
                " expires INTEGER NOT NULL)"
            )
            conn.execute(
                "INSERT INTO owner_sessions VALUES (?, ?, ?)",
                (digest(token), str(OWNER), int(time.time()) + SESSION_SECONDS),
            )
        auth = OwnerAuth("https://auth.example.test", "synthetic", OWNER, store)
        self.assertTrue(auth.is_active(token))
        auth.revoke(token)
        self.assertFalse(auth.is_active(token))

    def test_hosted_auth_requires_postgres_and_rejects_local_paths(self) -> None:
        for environment in ("e2", "e3"):
            with (
                self.subTest(environment=environment),
                patch.dict(
                    os.environ,
                    {
                        "APP_ENV": environment,
                        "SUPABASE_URL": "https://auth.example.test",
                        "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_synthetic",
                        "PAISA360_OWNER_ID": str(OWNER),
                    },
                    clear=True,
                ),
            ):
                with self.assertRaisesRegex(ValueError, "DATABASE_URL"):
                    OwnerAuth.from_env()
                os.environ["PAISA360_SESSION_DB"] = "synthetic.db"
                with self.assertRaisesRegex(ValueError, "Unset PAISA360_SESSION_DB"):
                    OwnerAuth.from_env()
