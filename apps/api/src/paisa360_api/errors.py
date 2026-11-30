from collections.abc import Mapping
from http import HTTPStatus
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException


def problem_response(
    status: int, code: str, headers: Mapping[str, str] | None = None
) -> JSONResponse:
    correlation_id = str(uuid4())
    title = HTTPStatus(status).phrase if status in HTTPStatus else "HTTP Error"
    response = JSONResponse(
        status_code=status,
        media_type="application/problem+json",
        headers=headers,
        content={
            "type": "about:blank",
            "title": title,
            "status": status,
            "code": code,
            "correlationId": correlation_id,
        },
    )
    response.headers["X-Correlation-ID"] = correlation_id
    return response


def register_exception_handlers(app: FastAPI) -> None:
    async def http_error(request: Request, exc: Exception) -> JSONResponse:
        assert isinstance(exc, HTTPException)
        return problem_response(exc.status_code, f"HTTP_{exc.status_code}", exc.headers)

    async def validation_error(request: Request, exc: Exception) -> JSONResponse:
        return problem_response(422, "REQUEST_VALIDATION_FAILED")

    async def server_error(request: Request, exc: Exception) -> JSONResponse:
        return problem_response(500, "INTERNAL_SERVER_ERROR")

    app.add_exception_handler(HTTPException, http_error)
    app.add_exception_handler(RequestValidationError, validation_error)
    app.add_exception_handler(Exception, server_error)
