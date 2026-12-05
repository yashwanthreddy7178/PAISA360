"""Exercise the E1 transport using a real Redis broker and a solo Celery worker."""

import base64
import json
import os
import secrets
import subprocess
from uuid import UUID, uuid4

from celery import Celery  # type: ignore[import-not-found]
from celery.contrib.testing.worker import start_worker  # type: ignore[import-not-found]
from celery.result import allow_join_result  # type: ignore[import-not-found]

from paisa360_api.modules.jobs.infrastructure.celery import TASK_NAME

API_PYTHON = "/usr/local/bin/python"
app = Celery("e1", broker="redis://redis:6379/0", backend="redis://redis:6379/1")
app.conf.update(task_default_queue=f"e1-{uuid4().hex}", accept_content=["json"])


def scenario(*args: str) -> str:
    return subprocess.check_output([API_PYTHON, "/checks/scenario.py", *args], text=True).strip()


@app.task(name=TASK_NAME)  # type: ignore[untyped-decorator]
def consume(job_id: str) -> str:
    return scenario("consume", str(UUID(job_id)))


if __name__ == "__main__":
    os.environ["E1_OWNER"] = str(uuid4())
    os.environ["PLAID_TOKEN_ACTIVE_KEY"] = "e1"
    os.environ["PLAID_TOKEN_KEYS"] = json.dumps(
        {"e1": base64.urlsafe_b64encode(secrets.token_bytes(32)).decode()}
    )
    subprocess.run([API_PYTHON, "-m", "alembic", "upgrade", "head"], check=True)
    job_id = str(UUID(scenario("exchange")))
    with start_worker(app, pool="solo", perform_ping_check=False), allow_join_result():
        for expected in ("processed", "duplicate"):
            delivery = app.send_task(TASK_NAME, args=[job_id], serializer="json", retry=False)
            assert delivery.get(timeout=45) == expected
            delivery.forget()
    scenario("verify", job_id)
    print("PASS E1 API exchange, committed outbox, Redis delivery, account import and replay")
