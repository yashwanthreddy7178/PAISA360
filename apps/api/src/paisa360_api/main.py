from typing import Literal

from fastapi import APIRouter, FastAPI
from pydantic import BaseModel

from paisa360_api.config import Settings
from paisa360_api.errors import register_exception_handlers


class Liveness(BaseModel):
    status: Literal["ok"]


def liveness() -> Liveness:
    return Liveness(status="ok")


def create_app() -> FastAPI:
    settings = Settings.from_env()
    application = FastAPI(title="Paisa360 API", version="1.0.0")
    application.state.settings = settings
    register_exception_handlers(application)

    application.get("/health/live", operation_id="getLiveness")(liveness)
    v1 = APIRouter(prefix="/api/v1")
    v1.get("/health/live", operation_id="getV1Liveness")(liveness)
    application.include_router(v1)
    return application


app = create_app()
