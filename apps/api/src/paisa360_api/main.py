from typing import Literal

from fastapi import APIRouter, FastAPI
from pydantic import BaseModel

from paisa360_api.config import Settings
from paisa360_api.dependencies import ApiDependencies
from paisa360_api.errors import register_exception_handlers
from paisa360_api.health import router as health_router


class Liveness(BaseModel):
    status: Literal["ok"]


def liveness() -> Liveness:
    return Liveness(status="ok")


def create_app(*, dependencies: ApiDependencies | None = None) -> FastAPI:
    settings = Settings.from_env()
    application = FastAPI(title="Paisa360 API", version="1.0.0")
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
