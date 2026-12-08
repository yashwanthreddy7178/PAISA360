"""Shared setup for API checks against the disposable migrated PostgreSQL database."""

import asyncio
import os
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, cast
from uuid import UUID, uuid4

import httpx
from check_migrations import runtime_url
from fastapi import Request
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import make_url

from paisa360_api.dependencies import ApiDependencies
from paisa360_api.main import create_app, database_lifespan

PRIVATE = "private, no-store"


def migration_engine() -> Engine:
    """The disposable migration database. The API is pointed at its runtime role."""
    url = make_url(os.environ["MIGRATION_DATABASE_URL"])
    if url.database != "paisa360_migration_test":
        raise ValueError("Use the disposable paisa360_migration_test database.")
    os.environ["DATABASE_URL"] = runtime_url(os.environ["MIGRATION_DATABASE_URL"])
    return create_engine(url.set(drivername="postgresql+psycopg"), hide_parameters=True)


def synthetic_owners(engine: Engine, *names: str, app_users: bool = False) -> dict[str, UUID]:
    """New signed-up owners, by name. With `app_users` they also have a paisa360.users row."""
    owners = {name: uuid4() for name in names}
    with engine.begin() as db:
        for user in owners.values():
            db.execute(text("INSERT INTO auth.users (id) VALUES (:id)"), {"id": user})
            if app_users:
                db.execute(
                    text("INSERT INTO paisa360.users (id) VALUES (:id) ON CONFLICT DO NOTHING"),
                    {"id": user},
                )
    return owners


@dataclass(frozen=True)
class ApiCheck:
    """The API client. A request's `Authorization` header names the owner making it."""

    client: TestClient
    private_statuses: tuple[int, ...]

    def call(
        self, method: str, path: str, status: int = 200, who: str = "owner", **kwargs: Any
    ) -> httpx.Response:
        response = self.client.request(method, path, headers={"Authorization": who}, **kwargs)
        assert response.status_code == status, (path, response.status_code, response.text)
        if status in self.private_statuses:
            assert response.headers.get("Cache-Control") == PRIVATE, path
        return cast(httpx.Response, response)


@contextmanager
def api_client(
    owners: dict[str, UUID], private_statuses: tuple[int, ...] = ()
) -> Iterator[ApiCheck]:
    """Run the API on the migrated database for `owners`.

    Responses with a status in `private_statuses` must not be cached.
    """

    async def resolve(request: Request) -> UUID | None:
        return owners.get(request.headers.get("Authorization", ""))

    application = create_app(dependencies=ApiDependencies(resolve_owner=resolve))
    application.router.lifespan_context = database_lifespan
    with TestClient(
        application,
        base_url="http://testserver/api/v1",
        backend_options={"loop_factory": asyncio.SelectorEventLoop},
    ) as client:
        yield ApiCheck(client, private_statuses)
