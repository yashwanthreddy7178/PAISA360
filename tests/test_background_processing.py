"""Synthetic durable job checks for TC-BE-003 and TC-BE-005."""

import sqlite3
import unittest
from collections.abc import Iterator
from contextlib import closing, contextmanager
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from unittest.mock import Mock
from uuid import UUID

from paisa360_api.modules.jobs.application.ports import JobTransaction
from paisa360_api.modules.jobs.application.processing import (
    DELIVERY_LEASE,
    MAX_ATTEMPTS,
    JobProcessor,
)
from paisa360_api.modules.jobs.domain.job import Job
from paisa360_api.modules.jobs.infrastructure.celery import TASK_NAME, publish_job, register_worker

NOW = datetime(2026, 1, 1, tzinfo=UTC)


class SqliteOutbox:
    def __init__(self, database: sqlite3.Connection, job: Job) -> None:
        self.resources = database
        self.job = job
        database.executescript(
            """
            CREATE TABLE outbox (
                id TEXT PRIMARY KEY, status TEXT, attempts INTEGER, failure_code TEXT,
                available_at TEXT, leased_until TEXT
            );
            CREATE TABLE effects (job_id TEXT);
            """
        )

    @contextmanager
    def transaction(self) -> Iterator[JobTransaction[sqlite3.Connection]]:
        self.resources.execute("BEGIN IMMEDIATE")
        try:
            yield self
            self.resources.execute("COMMIT")
        except BaseException:
            self.resources.execute("ROLLBACK")
            raise

    async def enqueue(self, job: Job) -> None:
        self.resources.execute(
            "INSERT INTO outbox VALUES (?, ?, ?, ?, ?, NULL) ON CONFLICT(id) DO NOTHING",
            (str(job.id), job.status, job.attempts, job.failure_code, job.available_at.isoformat()),
        )

    def lock(self, job_id: UUID) -> Job | None:
        row = self.resources.execute(
            "SELECT status, attempts, failure_code, available_at FROM outbox WHERE id = ?",
            (str(job_id),),
        ).fetchone()
        if row is None:
            return None
        return replace(
            self.job,
            status=row[0],
            attempts=row[1],
            failure_code=row[2],
            available_at=datetime.fromisoformat(row[3]),
        )

    def save(self, job: Job) -> None:
        self.resources.execute(
            """UPDATE outbox SET status = ?, attempts = ?, failure_code = ?,
               available_at = ?, leased_until = NULL WHERE id = ?""",
            (job.status, job.attempts, job.failure_code, job.available_at.isoformat(), str(job.id)),
        )

    @contextmanager
    def savepoint(self) -> Iterator[None]:
        self.resources.execute("SAVEPOINT handler")
        try:
            yield
        except Exception:
            self.resources.execute("ROLLBACK TO handler")
            raise
        finally:
            self.resources.execute("RELEASE handler")

    def lease_due(self, now: datetime, until: datetime, limit: int) -> list[UUID]:
        rows = self.resources.execute(
            """SELECT id FROM outbox WHERE status = 'pending' AND available_at <= ?
               AND (leased_until IS NULL OR leased_until <= ?) ORDER BY available_at, id LIMIT ?""",
            (now.isoformat(), now.isoformat(), limit),
        ).fetchall()
        self.resources.executemany(
            "UPDATE outbox SET leased_until = ? WHERE id = ?",
            [(until.isoformat(), row[0]) for row in rows],
        )
        return [UUID(row[0]) for row in rows]


class BackgroundProcessingTest(unittest.IsolatedAsyncioTestCase):
    async def test_transactional_enqueue_retry_dead_letter_and_duplicate_delivery(self) -> None:
        job = Job(UUID(int=1), UUID(int=2), "synthetic", UUID(int=3), NOW)
        with closing(sqlite3.connect(":memory:", autocommit=True)) as database:
            store = SqliteOutbox(database, job)
            failing = True

            def write(job: Job, database: sqlite3.Connection) -> None:
                database.execute("INSERT INTO effects VALUES (?)", (str(job.id),))
                if failing:
                    raise ValueError("synthetic private error")

            processor = JobProcessor(store.transaction, {"synthetic": write})
            publish = Mock(side_effect=ConnectionError)
            with self.assertRaisesRegex(RuntimeError, "abort"), store.transaction():
                database.execute("INSERT INTO effects VALUES (?)", (str(job.id),))
                await store.enqueue(job)
                raise RuntimeError("abort")
            self.assertEqual(processor.relay(publish, NOW), 0)
            self.assertEqual(database.execute("SELECT COUNT(*) FROM effects").fetchone(), (0,))

            with store.transaction():
                await store.enqueue(job)
                await store.enqueue(job)
            with self.assertRaises(ConnectionError):
                processor.relay(publish, NOW)
            publish.side_effect = None
            self.assertEqual(processor.relay(publish, NOW), 0)
            now = NOW + DELIVERY_LEASE
            self.assertEqual(processor.relay(publish, now), 1)

            for attempt in range(1, MAX_ATTEMPTS + 1):
                processor.run(job.id, now)
                processor.run(job.id, now)
                state = store.lock(job.id)
                assert state is not None
                self.assertEqual(state.attempts, attempt)
                self.assertEqual(state.failure_code, "HANDLER_FAILED")
                self.assertEqual(
                    state.available_at - now, timedelta(seconds=30 * 2 ** (attempt - 1))
                )
                self.assertEqual(database.execute("SELECT COUNT(*) FROM effects").fetchone(), (0,))
                now = state.available_at
            dead_letter = store.lock(job.id)
            assert dead_letter is not None
            self.assertEqual(dead_letter.status, "dead_letter")
            self.assertEqual(processor.relay(publish, now), 0)
            self.assertTrue(processor.recover(job.id, now))
            self.assertFalse(processor.recover(job.id, now))
            failing = False
            self.assertEqual(processor.relay(publish, now), 1)
            processor.run(job.id, now)
            processor.run(job.id, now)
            self.assertEqual(database.execute("SELECT COUNT(*) FROM effects").fetchone(), (1,))
            recovered = store.lock(job.id)
            assert recovered is not None
            self.assertEqual(
                (recovered.status, recovered.attempts, recovered.failure_code),
                ("succeeded", 1, None),
            )

    def test_celery_adapter_only_transports_the_job_id(self) -> None:
        app = Mock()
        decorator = app.task.return_value
        processor = Mock(spec=JobProcessor)
        register_worker(app, processor)
        app.task.assert_called_once_with(name=TASK_NAME, acks_late=True, ignore_result=True)
        job_id = UUID(int=1)
        publish_job(app, job_id)
        app.send_task.assert_called_once_with(
            TASK_NAME, args=(str(job_id),), serializer="json", retry=False
        )
        (task,), _ = decorator.call_args
        task(str(job_id))
        (received_id, timestamp), _ = processor.run.call_args
        self.assertEqual(received_id, job_id)
        self.assertEqual(timestamp.tzinfo, UTC)
