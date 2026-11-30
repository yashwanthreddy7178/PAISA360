from collections.abc import Callable
from datetime import UTC, datetime
from typing import Protocol
from uuid import UUID

from paisa360_api.modules.jobs.application.processing import JobProcessor

TASK_NAME = "paisa360.process_job"


class CeleryPublisher(Protocol):
    def send_task(self, name: str, *, args: tuple[str], serializer: str, retry: bool) -> object: ...


class CeleryRegistrar(Protocol):
    def task(
        self, *, name: str, acks_late: bool, ignore_result: bool
    ) -> Callable[[Callable[[str], None]], object]: ...


def publish_job(app: CeleryPublisher, job_id: UUID) -> None:
    app.send_task(TASK_NAME, args=(str(job_id),), serializer="json", retry=False)


def register_worker[Resources](app: CeleryRegistrar, processor: JobProcessor[Resources]) -> None:
    @app.task(name=TASK_NAME, acks_late=True, ignore_result=True)
    def process_job(job_id: str) -> None:
        processor.run(UUID(job_id), datetime.now(UTC))
