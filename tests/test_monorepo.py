"""Smoke checks for the built API package (TC-ENV-005)."""

import unittest

import httpx

from paisa360_api.main import app


class MonorepoSmokeTest(unittest.IsolatedAsyncioTestCase):
    async def test_api_liveness(self) -> None:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            response = await client.get("/health/live")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})
