"""The scheduled worker processes due Plaid jobs and reports failed runs as errors."""

import os
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from paisa360_api import worker


class WorkerTest(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch.dict(os.environ, {}, clear=True))
        self.drain = self.enterContext(patch.object(worker, "drain", new_callable=AsyncMock))
        self.client = self.enterContext(TestClient(worker.app))

    def test_an_event_processes_one_batch_of_due_jobs(self) -> None:
        self.drain.return_value = 3
        response = self.client.post("/events", json={})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"processed": 3})
        self.drain.assert_awaited_once_with(worker.BATCH_LIMIT)

    def test_a_failed_run_is_answered_as_an_error(self) -> None:
        # The Lambda Web Adapter reports 5xx answers as failed invocations. The error must not
        # escape the app, or the adapter's next request on that instance fails too.
        cases = (
            (RuntimeError("synthetic failure"), 500, "INTERNAL_SERVER_ERROR"),
            (OperationalError("SELECT 1", {}, Exception("synthetic")), 503, "DATABASE_UNAVAILABLE"),
        )
        for error, status, code in cases:
            with self.subTest(status=status):
                self.drain.side_effect = error
                with self.assertLogs("paisa360_api.errors", "WARNING"):
                    response = self.client.post("/events", json={})
                self.assertEqual(response.status_code, status)
                self.assertEqual(response.json()["code"], code)
                self.assertNotIn("synthetic", response.text)

    def test_only_liveness_and_events_are_served(self) -> None:
        self.assertEqual(self.client.get("/health/live").json(), {"status": "ok"})
        for path in ("/docs", "/openapi.json", "/api/v1/auth/session"):
            with self.subTest(path=path):
                self.assertEqual(self.client.get(path).status_code, 404)
        self.assertEqual(self.client.get("/events").status_code, 405)
        self.drain.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
