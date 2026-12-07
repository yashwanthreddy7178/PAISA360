"""PFA1-32 verification for TC-ENV-001 and TC-BE-006."""

import os
import unittest
from unittest.mock import patch
from uuid import UUID

from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from paisa360_api.main import create_app


class ApiConfigurationTest(unittest.TestCase):
    def test_rejects_live_provider_settings_in_lower_environments(self) -> None:
        for environment in ("e0", "e1", "e2"):
            for setting in (
                {"PLAID_ENV": "production"},
                {"ENABLE_PLAID_LIVE": "true"},
                {"PLAID_ENV": "production", "ENABLE_PLAID_LIVE": "true"},
            ):
                with (
                    self.subTest(environment=environment, setting=setting),
                    patch.dict(os.environ, {"APP_ENV": environment, **setting}, clear=True),
                    self.assertRaisesRegex(ValueError, "requires APP_ENV=e3"),
                ):
                    create_app()

    def test_rejects_invalid_config_without_echoing_values(self) -> None:
        for key in ("APP_ENV", "PLAID_ENV", "ENABLE_PLAID_LIVE", "METRICS_TOKEN"):
            with (
                self.subTest(key=key),
                patch.dict(os.environ, {key: "synthetic-invalid-value"}, clear=True),
                self.assertRaisesRegex(ValueError, key) as error,
            ):
                create_app()
            self.assertNotIn("synthetic-invalid-value", str(error.exception))

    def test_e0_serves_liveness_and_openapi(self) -> None:
        config = {"APP_ENV": "e0", "PLAID_ENV": "sandbox", "ENABLE_PLAID_LIVE": "false"}
        with patch.dict(os.environ, config, clear=True), TestClient(create_app()) as client:
            self.assertEqual(client.get("/health/live").json(), {"status": "ok"})
            self.assertEqual(client.get("/api/v1/health/live").json(), {"status": "ok"})
            response = client.get("/openapi.json")
            self.assertEqual(response.status_code, 200)
            self.assertIn("/api/v1/health/live", response.json()["paths"])


class ApiErrorsTest(unittest.TestCase):
    def test_errors_are_structured_and_omit_internal_details(self) -> None:
        with patch.dict(os.environ, {}, clear=True):
            app = create_app()

        @app.get("/synthetic")
        def synthetic(count: int) -> None:
            if count == 0:
                raise HTTPException(
                    401, "synthetic-private-value", headers={"WWW-Authenticate": "Bearer"}
                )
            raise RuntimeError("synthetic-private-value")

        with TestClient(app, raise_server_exceptions=False) as client:
            cases = (
                (client.get("/missing"), 404, "HTTP_404"),
                (
                    client.get("/synthetic?count=synthetic-private-value"),
                    422,
                    "REQUEST_VALIDATION_FAILED",
                ),
                (client.get("/synthetic?count=1"), 500, "INTERNAL_SERVER_ERROR"),
                (client.get("/synthetic?count=0"), 401, "HTTP_401"),
            )
            for response, status, code in cases:
                with self.subTest(status=status):
                    self.assertEqual(response.status_code, status)
                    self.assertEqual(response.headers["content-type"], "application/problem+json")
                    self.assertNotIn("synthetic-private-value", response.text)
                    body = response.json()
                    self.assertEqual(body["type"], "about:blank")
                    self.assertEqual(body["status"], status)
                    self.assertEqual(body["code"], code)
                    self.assertEqual(body["correlationId"], response.headers["X-Correlation-ID"])
                    self.assertEqual(UUID(body["correlationId"]).version, 4)
            self.assertEqual(cases[-1][0].headers["WWW-Authenticate"], "Bearer")

    def test_server_errors_are_answered_inside_the_app(self) -> None:
        # Behind the Lambda Web Adapter, an error that escapes the app closes the connection
        # the adapter reuses, and the next request on that instance fails.
        with patch.dict(os.environ, {}, clear=True):
            app = create_app()

        @app.get("/synthetic")
        def synthetic(kind: str) -> None:
            if kind == "database":
                raise OperationalError("SELECT 1", {}, Exception("synthetic-private-value"))
            raise RuntimeError("synthetic-private-value")

        # The client re-raises any error that escapes the app.
        with TestClient(app) as client, self.assertLogs("paisa360_api.errors", "WARNING"):
            database = client.get("/synthetic?kind=database")
            unhandled = client.get("/synthetic?kind=bug")
        self.assertEqual(database.status_code, 503)
        self.assertEqual(database.json()["code"], "DATABASE_UNAVAILABLE")
        self.assertEqual(database.headers["Retry-After"], "1")
        self.assertEqual(unhandled.status_code, 500)
        self.assertEqual(unhandled.json()["code"], "INTERNAL_SERVER_ERROR")
        for response in (database, unhandled):
            self.assertNotIn("synthetic-private-value", response.text)
