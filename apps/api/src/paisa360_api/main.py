import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import replace
from typing import Literal

from fastapi import APIRouter, FastAPI
from pydantic import BaseModel
from sqlalchemy import text

from paisa360_api.auth import OwnerAuth
from paisa360_api.auth import router as auth_router
from paisa360_api.config import Settings
from paisa360_api.dependencies import ApiDependencies
from paisa360_api.errors import register_exception_handlers
from paisa360_api.financial import router as financial_router
from paisa360_api.health import router as health_router
from paisa360_api.persistence.database import runtime_engine, session_factory
from paisa360_api.persistence.export import export_reader, financial_record_reader
from paisa360_api.persistence.unit_of_work import unit_of_work_factory


class Liveness(BaseModel):
    status: Literal["ok"]


def liveness() -> Liveness:
    return Liveness(status="ok")


@asynccontextmanager
async def database_lifespan(application: FastAPI) -> AsyncIterator[None]:
    if not os.environ.get("DATABASE_URL"):
        yield
        return

    engine = runtime_engine()
    sessions = session_factory(engine)

    async def check_database() -> bool:
        async with engine.connect() as connection:
            return bool(await connection.scalar(text("SELECT 1")))

    application.state.dependencies = replace(
        application.state.dependencies,
        unit_of_work_factory=unit_of_work_factory(sessions),
        check_database=check_database,
        read_export=export_reader(sessions),
        read_financial_record=financial_record_reader(sessions),
    )
    try:
        yield
    finally:
        await engine.dispose()


def create_app(*, dependencies: ApiDependencies | None = None) -> FastAPI:
    settings = Settings.from_env()
    application = FastAPI(
        title="Paisa360 API",
        version="1.0.0",
        lifespan=database_lifespan if dependencies is None else None,
    )
    application.state.settings = settings
    auth = OwnerAuth.from_env()
    application.state.owner_auth = auth
    resolved_dependencies = dependencies if dependencies is not None else ApiDependencies()
    if auth is not None and resolved_dependencies.resolve_owner is None:
        resolved_dependencies = replace(resolved_dependencies, resolve_owner=auth.resolve_owner)
    application.state.dependencies = resolved_dependencies
    register_exception_handlers(application)

    application.get("/health/live", operation_id="getLiveness")(liveness)
    application.include_router(health_router)
    v1 = APIRouter(prefix="/api/v1")
    v1.get("/health/live", operation_id="getV1Liveness")(liveness)
    v1.include_router(auth_router)
    v1.include_router(financial_router)
    application.include_router(v1)
    return application


app = create_app()
