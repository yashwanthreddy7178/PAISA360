from asyncio import timeout
from hmac import compare_digest
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import PlainTextResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

from paisa360_api.config import Settings
from paisa360_api.dependencies import ApiDependencies
from paisa360_api.errors import problem_responses

router = APIRouter()
DATABASE_CHECK_TIMEOUT = 1.0


class Readiness(BaseModel):
    status: Literal["ready"]


@router.get("/health/ready", operation_id="getReadiness", responses=problem_responses(503))
async def readiness(request: Request) -> Readiness:
    dependencies: ApiDependencies = request.app.state.dependencies
    if dependencies.check_database is not None:
        try:
            async with timeout(DATABASE_CHECK_TIMEOUT):
                if await dependencies.check_database():
                    return Readiness(status="ready")
        except Exception:  # noqa: BLE001 - dependency errors must remain private
            raise HTTPException(status_code=503) from None
    raise HTTPException(status_code=503)


@router.get("/metrics", include_in_schema=False)
async def metrics(
    request: Request,
    credentials: Annotated[
        HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))
    ],
) -> PlainTextResponse:
    settings: Settings = request.app.state.settings
    if (
        settings.metrics_token is None
        or credentials is None
        or not compare_digest(credentials.credentials.encode(), settings.metrics_token.encode())
    ):
        raise HTTPException(status_code=401, headers={"WWW-Authenticate": "Bearer"})

    return PlainTextResponse(
        "# HELP paisa360_api_up Whether the API process can serve metrics.\n"
        "# TYPE paisa360_api_up gauge\n"
        "paisa360_api_up 1\n",
        media_type="text/plain; version=0.0.4",
        headers={"Cache-Control": "no-store"},
    )
