"""PFA1-91 and PFA1-135: hosted settings, and E3 on Plaid Production.

E2 and E3 refuse to start without their settings, E3 stays off until approved, and E3 uses
Plaid only as Production with its own key ring. Covers TC-ENV-001 (no live or Sandbox
provider where it doesn't belong), TC-ENV-002 (E3 shares no Plaid key with E2) and TC-ENV-005
(a correctly configured E3 API starts and answers its liveness check). All values are
synthetic, and no test calls Plaid.
"""

import base64
import json
import os
import sys
import unittest
from pathlib import Path
from secrets import token_hex
from unittest.mock import patch
from uuid import uuid4

import plaid  # type: ignore[import-untyped]
from fastapi.testclient import TestClient

from paisa360_api import worker
from paisa360_api.config import Settings
from paisa360_api.main import create_app
from paisa360_api.modules.plaid.client import plaid_client

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import deploy_api_lambda

# Generated, so the secret scan sees no credential-shaped literal.
SECRET = token_hex(16)
VERIFIED = (
    f"postgresql://paisa360_runtime:{SECRET}@db.example.test:6543/postgres"
    "?sslmode=verify-full&sslrootcert=/app/certs/supabase-root-2021-ca.crt"
)
# What a hosted API needs, with a database URL that verifies TLS.
HOSTED = {
    "DATABASE_URL": VERIFIED,
    "SUPABASE_URL": "https://synthetic-project.supabase.invalid",
    "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_synthetic",
    "PAISA360_OWNER_ID": str(uuid4()),
}
# An all-zero key: valid in shape, and plainly not a real one.
ZERO_KEY = base64.b64encode(bytes(32)).decode()
# A complete E3 Plaid configuration, as the Trial plan's Production keys would fill it in.
PLAID = {
    "PLAID_ENV": "production",
    "ENABLE_PLAID_LIVE": "true",
    "PLAID_CLIENT_ID": "syntheticclient",
    "PLAID_SECRET": token_hex(15),
    "PLAID_TOKEN_ACTIVE_KEY": "e3-1",
    "PLAID_TOKEN_KEYS": json.dumps({"e3-1": ZERO_KEY}),
    "PLAID_REDIRECT_URI": "https://web.example.test/accounts/connect",
    "PLAID_WEBHOOK_URL": "https://api.example.test/api/v1/plaid/webhook",
}


class HostedStartupTest(unittest.TestCase):
    def test_hosted_api_names_every_missing_setting_without_values(self) -> None:
        for environment in ("e2", "e3"):
            for missing in HOSTED:
                config = {"APP_ENV": environment, **HOSTED}
                del config[missing]
                with (
                    self.subTest(environment=environment, missing=missing),
                    patch.dict(os.environ, config, clear=True),
                    self.assertRaisesRegex(ValueError, f"can't start without {missing}") as error,
                ):
                    create_app()
                self.assertNotIn(SECRET, str(error.exception))

        with (
            patch.dict(os.environ, {"APP_ENV": "e3"}, clear=True),
            self.assertRaises(ValueError) as error,
        ):
            create_app()
        self.assertEqual(
            str(error.exception),
            "APP_ENV=e3 can't start without DATABASE_URL, SUPABASE_URL, "
            "SUPABASE_PUBLISHABLE_KEY, PAISA360_OWNER_ID.",
        )

    def test_e0_starts_without_hosted_settings(self) -> None:
        with patch.dict(os.environ, {"APP_ENV": "e0"}, clear=True):
            create_app()

    def test_retired_e1_label_is_rejected(self) -> None:
        with (
            patch.dict(os.environ, {"APP_ENV": "e1"}, clear=True),
            self.assertRaisesRegex(ValueError, "APP_ENV must be e0, e2, or e3"),
        ):
            create_app()

    def test_e3_requires_a_database_url_that_verifies_tls(self) -> None:
        base = VERIFIED.split("?")[0]
        for query in (
            "",
            "?sslmode=require&sslrootcert=/app/certs/supabase-root-2021-ca.crt",
            "?sslmode=verify-ca&sslrootcert=/app/certs/supabase-root-2021-ca.crt",
            "?sslmode=verify-full",
        ):
            config = {"APP_ENV": "e3", **HOSTED, "DATABASE_URL": base + query}
            with (
                self.subTest(query=query),
                patch.dict(os.environ, config, clear=True),
                self.assertRaisesRegex(ValueError, "verifies TLS") as error,
            ):
                create_app()
            self.assertNotIn(SECRET, str(error.exception))

    def test_e2_keeps_its_current_database_rules(self) -> None:
        # The image and session checks run E2 against a local database without TLS.
        local = f"postgresql://paisa360_runtime:{SECRET}@localhost:5432/postgres"
        with patch.dict(os.environ, {"APP_ENV": "e2", **HOSTED, "DATABASE_URL": local}, clear=True):
            create_app()

    def test_e3_refuses_sandbox_plaid(self) -> None:
        # TC-ENV-001: Sandbox items never mix with real accounts.
        sandbox = {**PLAID, "PLAID_ENV": "sandbox", "ENABLE_PLAID_LIVE": "false"}
        with (
            patch.dict(os.environ, {"APP_ENV": "e3", **HOSTED, **sandbox}, clear=True),
            self.assertRaisesRegex(ValueError, "uses Plaid Production"),
        ):
            create_app()

    def test_e3_names_missing_plaid_settings_without_values(self) -> None:
        for missing in (
            ("PLAID_CLIENT_ID", "PLAID_SECRET"),
            ("PLAID_TOKEN_ACTIVE_KEY",),
            ("PLAID_TOKEN_KEYS",),
            ("PLAID_REDIRECT_URI",),
            ("PLAID_WEBHOOK_URL",),
        ):
            config = {"APP_ENV": "e3", **HOSTED, **PLAID}
            for name in missing:
                del config[name]
            with (
                self.subTest(missing=missing),
                patch.dict(os.environ, config, clear=True),
                self.assertRaisesRegex(ValueError, f"also needs {', '.join(missing)}") as error,
            ):
                create_app()
            for secret in ("PLAID_SECRET", "PLAID_TOKEN_KEYS"):
                self.assertNotIn(PLAID[secret], str(error.exception))

    def test_e3_refuses_a_key_ring_shared_with_another_environment(self) -> None:
        # TC-ENV-002: E2's key ring, copied into E3, is refused.
        for active, keys in (
            ("e2-1", {"e2-1": ZERO_KEY}),
            ("e3-1", {"e3-1": ZERO_KEY, "e2-1": ZERO_KEY}),
            ("e2-1", {"e3-1": ZERO_KEY}),
        ):
            config = {
                "APP_ENV": "e3",
                **HOSTED,
                **PLAID,
                "PLAID_TOKEN_ACTIVE_KEY": active,
                "PLAID_TOKEN_KEYS": json.dumps(keys),
            }
            with (
                self.subTest(active=active, keys=list(keys)),
                patch.dict(os.environ, config, clear=True),
                self.assertRaisesRegex(ValueError, "start with 'e3-'") as error,
            ):
                create_app()
            self.assertNotIn(ZERO_KEY, str(error.exception))

    def test_e3_with_plaid_starts_against_plaid_production(self) -> None:
        with patch.dict(os.environ, {"APP_ENV": "e3", **HOSTED, **PLAID}, clear=True):
            app = create_app()
            link = app.state.plaid_link
            self.assertIsNotNone(link)
            self.assertEqual(
                link._provider.api_client.configuration.host, plaid.Environment.Production
            )
            with TestClient(app) as client:
                self.assertEqual(client.get("/api/v1/health/live").json(), {"status": "ok"})
                self.assertIsNotNone(app.state.plaid_exchange)

    def test_e3_stops_when_its_key_ring_is_broken(self) -> None:
        # Below E3 the API runs and answers 503 for Plaid. Production stops instead.
        broken = {**PLAID, "PLAID_TOKEN_KEYS": json.dumps({"e3-1": "not-a-key"})}
        with (
            patch.dict(os.environ, {"APP_ENV": "e3", **HOSTED, **broken}, clear=True),
            self.assertRaisesRegex(ValueError, "PLAID_TOKEN_KEYS"),
            TestClient(create_app()),
        ):
            pass

    def test_a_correct_e3_api_starts_and_answers_liveness(self) -> None:
        # TC-ENV-005, in process: the engines connect lazily, so no database is reached.
        with (
            patch.dict(os.environ, {"APP_ENV": "e3", **HOSTED}, clear=True),
            TestClient(create_app()) as client,
        ):
            self.assertEqual(client.get("/api/v1/health/live").json(), {"status": "ok"})

    def test_the_worker_checks_its_settings_before_serving(self) -> None:
        with patch("paisa360_api.worker.uvicorn.run") as serve:
            with (
                patch.dict(os.environ, {"APP_ENV": "e3"}, clear=True),
                self.assertRaisesRegex(ValueError, "can't start without DATABASE_URL"),
            ):
                worker.main()
            serve.assert_not_called()

            # The worker signs no one in, so it needs no Supabase settings.
            with patch.dict(os.environ, {"APP_ENV": "e3", "DATABASE_URL": VERIFIED}, clear=True):
                worker.main()
            serve.assert_called_once()


class ProductionDeployTest(unittest.TestCase):
    DIGEST = "sha256:" + "0" * 64

    def test_e3_deployment_is_off_until_enabled(self) -> None:
        for value in (None, "false", "TRUE", "yes"):
            config = {} if value is None else {"E3_DEPLOY_ENABLED": value}
            with (
                self.subTest(value=value),
                patch.dict(os.environ, config, clear=True),
                self.assertRaisesRegex(SystemExit, "E3 deployment is disabled"),
            ):
                deploy_api_lambda.check_production(self.DIGEST)

    def test_e3_only_promotes_a_tested_digest(self) -> None:
        with (
            patch.dict(os.environ, {"E3_DEPLOY_ENABLED": "true"}, clear=True),
            self.assertRaisesRegex(SystemExit, "--image-digest"),
        ):
            deploy_api_lambda.check_production(None)

    def test_e3_deployment_checks_plaid_like_the_api(self) -> None:
        approved = {"E3_DEPLOY_ENABLED": "true"}
        cases = (
            ({"PLAID_ENV": "sandbox", "ENABLE_PLAID_LIVE": "false"}, "uses Plaid Production"),
            ({"PLAID_WEBHOOK_URL": ""}, "also needs PLAID_WEBHOOK_URL"),
            ({"PLAID_TOKEN_ACTIVE_KEY": "e2-1"}, "starts with 'e3-'"),
            ({"PLAID_TOKEN_KEYS": json.dumps({"e2-1": ZERO_KEY})}, "starts with 'e3-'"),
        )
        for change, message in cases:
            with (
                self.subTest(change=list(change)),
                patch.dict(os.environ, {**approved, **PLAID, **change}, clear=True),
                self.assertRaisesRegex(SystemExit, message) as error,
            ):
                deploy_api_lambda.check_production(self.DIGEST)
            self.assertNotIn(ZERO_KEY, str(error.exception))

    def test_an_approved_promotion_passes(self) -> None:
        for plaid_settings in ({}, PLAID):
            with (
                self.subTest(plaid=bool(plaid_settings)),
                patch.dict(os.environ, {"E3_DEPLOY_ENABLED": "true", **plaid_settings}, clear=True),
            ):
                deploy_api_lambda.check_production(self.DIGEST)


class PlaidClientTest(unittest.TestCase):
    def settings(self, app_env: str, plaid_env: str, live: bool) -> Settings:
        return Settings(app_env, plaid_env, live, None, "syntheticclient", "syntheticsecret")

    def test_each_environment_reaches_its_plaid_host(self) -> None:
        for app_env, plaid_env, live, host in (
            ("e0", "sandbox", False, plaid.Environment.Sandbox),
            ("e2", "sandbox", False, plaid.Environment.Sandbox),
            ("e3", "production", True, plaid.Environment.Production),
        ):
            with self.subTest(app_env=app_env):
                client = plaid_client(self.settings(app_env, plaid_env, live))
                self.assertEqual(client.configuration.host, host)

    def test_production_is_refused_outside_e3_even_past_the_settings_checks(self) -> None:
        for settings in (
            self.settings("e2", "production", True),
            self.settings("e3", "production", False),
            self.settings("e3", "sandbox", True),
        ):
            with self.subTest(settings=settings), self.assertRaises(ValueError):
                plaid_client(settings)


if __name__ == "__main__":
    unittest.main()
