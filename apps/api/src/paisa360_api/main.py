from fastapi import FastAPI

app = FastAPI(title="Paisa360 API")


@app.get("/health/live")
def liveness() -> dict[str, str]:
    return {"status": "ok"}
