"""Retry policy for outbox jobs. scripts/check_repositories.py runs the worker on PostgreSQL."""

import unittest
from datetime import timedelta

from paisa360_api.modules.jobs.job import MAX_ATTEMPTS, retry_delay


class RetryPolicyTest(unittest.TestCase):
    def test_failed_attempts_back_off_until_dead_letter(self) -> None:
        self.assertEqual(MAX_ATTEMPTS, 4)
        self.assertEqual(
            [retry_delay(attempt) for attempt in range(1, MAX_ATTEMPTS + 2)],
            [timedelta(seconds=seconds) for seconds in (30, 60, 120, 240, 240)],
        )
