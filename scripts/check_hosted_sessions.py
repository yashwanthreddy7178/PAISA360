"""Check hosted session behavior against migrated, disposable PostgreSQL."""

import io
import json
import os
from contextlib import ExitStack
from secrets import token_urlsafe
from unittest.mock import patch
from uuid import uuid4

from check_migrations import runtime_url
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.pool import NullPool

from paisa360_api.auth import SESSION_SECONDS, digest
from paisa360_api.main import create_app
from paisa360_api.persistence.database import migration_engine

SESSION = "/api/v1/auth/session"


def main() -> None:
    url = make_url(os.environ["MIGRATION_DATABASE_URL"])
    if url.database != "paisa360_migration_test":
        raise ValueError("Run through check_database.py against disposable PostgreSQL.")
    owner = uuid4()
    admin = migration_engine(poolclass=NullPool)
    try:
        with admin.begin() as conn:
            conn.execute(text("INSERT INTO auth.users (id) VALUES (:id)"), {"id": owner})
            for role in ("anon", "authenticated", "service_role"):
                assert not conn.scalar(
                    text(
                        "SELECT has_table_privilege(:role, 'paisa360_auth.owner_sessions', 'SELECT')"
                    ),
                    {"role": role},
                )
        env = {
            "APP_ENV": "e2",
            "SUPABASE_URL": "https://synthetic.example.test",
            "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_" + token_urlsafe(24),
            "PAISA360_OWNER_ID": str(owner),
            "DATABASE_URL": runtime_url(os.environ["MIGRATION_DATABASE_URL"]),
        }
        credentials = {"email": "owner@example.test", "password": token_urlsafe(24)}
        provider_reply = json.dumps(
            {"user": {"id": str(owner), "email_confirmed_at": "synthetic"}}
        ).encode()
        with (
            patch.dict(os.environ, env, clear=True),
            patch(
                "paisa360_api.auth.urlopen", side_effect=lambda *a, **kw: io.BytesIO(provider_reply)
            ),
            ExitStack() as replicas,
        ):
            second = replicas.enter_context(TestClient(create_app()))
            with TestClient(create_app()) as first:
                grant = first.post(SESSION, json=credentials)
                assert grant.status_code == 200
                token = grant.json()["token"]
                headers = {"Authorization": f"Bearer {token}"}
                assert second.get(SESSION, headers=headers).status_code == 204

            restarted = replicas.enter_context(TestClient(create_app()))
            assert restarted.get(SESSION, headers=headers).status_code == 204
            with admin.connect() as conn:
                assert conn.scalar(
                    text("SELECT digest FROM paisa360_auth.owner_sessions")
                ) == digest(token)
            replacement = restarted.post(SESSION, json=credentials, headers=headers)
            assert replacement.status_code == 200
            assert second.get(SESSION, headers=headers).status_code == 401
            headers = {"Authorization": "Bearer " + replacement.json()["token"]}
            assert second.delete(SESSION, headers=headers).status_code == 204
            assert restarted.get(SESSION, headers=headers).status_code == 401
            with patch("paisa360_api.auth.time.time", return_value=1800000000):
                grant = second.post(SESSION, json=credentials)
                assert grant.status_code == 200
            with patch("paisa360_api.auth.time.time", return_value=1800000000 + SESSION_SECONDS):
                assert (
                    restarted.get(
                        SESSION, headers={"Authorization": "Bearer " + grant.json()["token"]}
                    ).status_code
                    == 401
                )
        print("PASS hosted session hash, restart, cross-instance rotation, revocation and expiry")
    finally:
        admin.dispose()


if __name__ == "__main__":
    main()
