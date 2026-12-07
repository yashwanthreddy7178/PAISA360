import logging
from collections.abc import Mapping
from http import HTTPStatus
from typing import Annotated, Any
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy.exc import OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeoutError
from starlette.exceptions import HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

PROBLEM_MEDIA_TYPE = "application/problem+json"
logger = logging.getLogger(__name__)


class Problem(BaseModel):
    type: str
    title: str
    status: Annotated[int, Field(ge=400, le=599)]
    code: Annotated[str, Field(min_length=1)]
    correlationId: Annotated[str, Field(min_length=1)]


def problem_responses(*statuses: int) -> dict[int | str, dict[str, Any]]:
    """Document the Problem Details media type for an operation's errors."""
    return {
        status: {
            "description": HTTPStatus(status).phrase,
            "content": {PROBLEM_MEDIA_TYPE: {"schema": Problem.model_json_schema()}},
        }
        for status in statuses
    }


def problem_response(
    status: int, code: str, headers: Mapping[str, str] | None = None
) -> JSONResponse:
    correlation_id = str(uuid4())
    title = HTTPStatus(status).phrase if status in HTTPStatus else "HTTP Error"
    problem = Problem(
        type="about:blank", title=title, status=status, code=code, correlationId=correlation_id
    )
    response = JSONResponse(
        status_code=status,
        media_type=PROBLEM_MEDIA_TYPE,
        headers=headers,
        content=problem.model_dump(),
    )
    response.headers["X-Correlation-ID"] = correlation_id
    return response


def register_exception_handlers(app: FastAPI) -> None:
    async def http_error(request: Request, exc: Exception) -> Response:
        assert isinstance(exc, HTTPException)
        if not 400 <= exc.status_code <= 599:
            return await http_exception_handler(request, exc)
        public_headers = {
            name: value
            for name, value in (exc.headers or {}).items()
            if name.lower() in {"allow", "retry-after", "www-authenticate"}
        }
        return problem_response(exc.status_code, f"HTTP_{exc.status_code}", public_headers)

    async def validation_error(request: Request, exc: Exception) -> JSONResponse:
        return problem_response(422, "REQUEST_VALIDATION_FAILED")

    async def database_unavailable(request: Request, exc: Exception) -> JSONResponse:
        # Covers refused or dropped connections, a full pooler and statement timeouts.
        logger.warning("Database unavailable", exc_info=exc)
        return problem_response(503, "DATABASE_UNAVAILABLE", {"Retry-After": "1"})

    app.add_exception_handler(HTTPException, http_error)
    app.add_exception_handler(RequestValidationError, validation_error)
    app.add_exception_handler(OperationalError, database_unavailable)
    app.add_exception_handler(PoolTimeoutError, database_unavailable)
    app.add_middleware(AnswerUnhandledErrors)


class AnswerUnhandledErrors:
    """Answer an unhandled error with a problem response, and don't re-raise it.

    Starlette's outer error middleware re-raises after it responds, and uvicorn then closes
    the connection. The Lambda Web Adapter reuses that connection, so the next request on
    the same instance would fail as well.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = False

        async def track(message: Message) -> None:
            nonlocal started
            started = started or message["type"] == "http.response.start"
            await send(message)

        try:
            await self.app(scope, receive, track)
        except Exception:
            if started:
                raise
            logger.exception("Unhandled error")
            await problem_response(500, "INTERNAL_SERVER_ERROR")(scope, receive, send)
