from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI(title="Paisa360 API", version="1.0.0")


class Liveness(BaseModel):
    status: Literal["ok"]


@app.get("/health/live", operation_id="getLiveness")
def liveness() -> Liveness:
    return Liveness(status="ok")
