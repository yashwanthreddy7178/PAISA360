"""TC-ENV-005 readiness and restricted metrics checks."""

import asyncio
import os
import sqlite3
import unittest
from contextlib import closing
from unittest.mock import patch

import httpx

from paisa360_api.config import Settings
from paisa360_api.dependencies import ApiDependencies
from paisa360_api.main import create_app


class ApiHealthTest(unittest.IsolatedAsyncioTestCase):
    async def test_readiness_probes_database_and_liveness_stays_independent(self) -> None:
        with closing(sqlite3.connect(":memory:")) as database:

            async def check_database() -> bool:
                return bool(database.execute("SELECT 1").fetchone() == (1,))

            app = create_app(dependencies=ApiDependencies(check_database=check_database))
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://testserver"
            ) as client:
                ready = await client.get("/health/ready")
                self.assertEqual(ready.status_code, 200)
                self.assertEqual(ready.json(), {"status": "ready"})
                database.close()
                failure = await client.get("/health/ready")
                self.assert_unavailable(failure)
                self.assertNotIn("closed database", failure.text)
                self.assertEqual((await client.get("/health/live")).json(), {"status": "ok"})
                self.assertEqual((await client.get("/api/v1/health/live")).status_code, 200)

    async def test_readiness_denies_unconfigured_failed_and_timed_out_checks(self) -> None:
        async def unavailable() -> bool:
            return False

        async def hangs() -> bool:
            await asyncio.Event().wait()
            return True

        for probe in (None, unavailable, hangs):
            with (
                self.subTest(probe=probe),
                patch("paisa360_api.health.DATABASE_CHECK_TIMEOUT", 0.01),
            ):
                app = create_app(dependencies=ApiDependencies(check_database=probe))
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app), base_url="http://testserver"
                ) as client:
                    self.assert_unavailable(await client.get("/health/ready"))

    async def test_metrics_require_dedicated_bearer_token(self) -> None:
        token = "synthetic_" + "x" * 32
        for environment in ({}, {"METRICS_TOKEN": token}):
            with (
                self.subTest(configured=bool(environment)),
                patch.dict(os.environ, environment, clear=True),
            ):
                app = create_app()
                self.assertNotIn(token, repr(Settings.from_env()))
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app), base_url="http://testserver"
                ) as client:
                    for headers in ({}, {"Authorization": "Bearer synthetic_wrong"}):
                        denied = await client.get("/metrics", headers=headers)
                        self.assertEqual(denied.status_code, 401)
                        self.assertEqual(denied.headers["WWW-Authenticate"], "Bearer")
                        self.assertNotIn("paisa360_api_up", denied.text)
                    response = await client.get(
                        "/metrics", headers={"Authorization": f"Bearer {token}"}
                    )
                    self.assertEqual(response.status_code, 200 if environment else 401)
                    self.assertNotIn(token, response.text)
                    if environment:
                        self.assertIn("paisa360_api_up 1\n", response.text)
                        self.assertEqual(response.headers["cache-control"], "no-store")
                        self.assertIn("version=0.0.4", response.headers["content-type"])
                    schema = (await client.get("/openapi.json")).json()["paths"]
                    self.assertNotIn("/metrics", schema)
                    self.assertIn(
                        "application/problem+json",
                        schema["/health/ready"]["get"]["responses"]["503"]["content"],
                    )

    def assert_unavailable(self, response: httpx.Response) -> None:
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.headers["content-type"], "application/problem+json")
        self.assertEqual(
            response.json(),
            {
                "code": "HTTP_503",
                "type": "about:blank",
                "status": 503,
                "title": "Service Unavailable",
                "correlationId": response.headers["X-Correlation-ID"],
            },
        )
