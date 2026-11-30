import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import APIRouter, FastAPI
from pydantic import BaseModel
from sqlalchemy import text

from paisa360_api.config import Settings
from paisa360_api.dependencies import ApiDependencies
from paisa360_api.errors import register_exception_handlers
from paisa360_api.health import router as health_router
from paisa360_api.persistence.database import runtime_engine, session_factory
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

    async def check_database() -> bool:
        async with engine.connect() as connection:
            return bool(await connection.scalar(text("SELECT 1")))

    application.state.dependencies = ApiDependencies(
        unit_of_work_factory=unit_of_work_factory(session_factory(engine)),
        check_database=check_database,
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
    application.state.dependencies = dependencies if dependencies is not None else ApiDependencies()
    register_exception_handlers(application)

    application.get("/health/live", operation_id="getLiveness")(liveness)
    application.include_router(health_router)
    v1 = APIRouter(prefix="/api/v1")
    v1.get("/health/live", operation_id="getV1Liveness")(liveness)
    application.include_router(v1)
    return application


app = create_app()
