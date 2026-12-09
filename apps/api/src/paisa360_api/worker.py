"""Process due Plaid outbox jobs when a scheduler invokes the worker function.

Hosted environments run this app as a separate Lambda function from the same image. EventBridge
Scheduler invokes it, and the Lambda Web Adapter forwards each non-HTTP event as a POST to
/events. Locally, `python -m paisa360_api.modules.plaid.initial_sync` does the same work.
"""

import os
from typing import Literal

import uvicorn
from fastapi import FastAPI
from pydantic import BaseModel

from paisa360_api.config import HOSTED_WORKER_SETTINGS, Settings, check_hosted_settings
from paisa360_api.errors import register_exception_handlers
from paisa360_api.modules.plaid.initial_sync import drain

# Jobs per invocation. Unfinished jobs wait for the next invocation. Concurrent invocations
# skip jobs that another invocation has locked.
BATCH_LIMIT = 20


class Liveness(BaseModel):
    status: Literal["ok"]


class Processed(BaseModel):
    processed: int


app = FastAPI(title="Paisa360 worker", docs_url=None, redoc_url=None, openapi_url=None)
# A failed run answers 500 or 503. The adapter reports those statuses as invocation errors.
register_exception_handlers(app)


@app.get("/health/live")
def liveness() -> Liveness:
    return Liveness(status="ok")


@app.post("/events")
async def process_due_jobs() -> Processed:
    return Processed(processed=await drain(BATCH_LIMIT))


def main() -> None:
    # Fail before the first scheduled run, not during it, when a setting is missing.
    check_hosted_settings(Settings.from_env(), HOSTED_WORKER_SETTINGS)
    # Only the Lambda Web Adapter calls the worker, from inside the same sandbox, and it
    # connects to 127.0.0.1 by default. Nothing else needs to reach it.
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=int(os.environ.get("PORT", "8000")),
        server_header=False,
        timeout_graceful_shutdown=25,
    )


if __name__ == "__main__":
    main()
