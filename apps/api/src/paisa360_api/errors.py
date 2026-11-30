from collections.abc import Mapping
from http import HTTPStatus
from typing import Annotated, Any
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException

PROBLEM_MEDIA_TYPE = "application/problem+json"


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

    async def server_error(request: Request, exc: Exception) -> JSONResponse:
        return problem_response(500, "INTERNAL_SERVER_ERROR")

    app.add_exception_handler(HTTPException, http_error)
    app.add_exception_handler(RequestValidationError, validation_error)
    app.add_exception_handler(Exception, server_error)
