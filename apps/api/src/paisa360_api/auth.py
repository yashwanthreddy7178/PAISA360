"""Supabase password verification and revocable Paisa360 sessions."""

from __future__ import annotations

import json
import os
import re
import secrets
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from hashlib import sha256
from typing import Annotated
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request as ProviderRequest
from urllib.request import urlopen
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, SecretStr
from sqlalchemy import (
    BigInteger,
    Column,
    Connection,
    Engine,
    MetaData,
    String,
    Table,
    Uuid,
    create_engine,
    select,
)
from sqlalchemy.engine import URL
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.pool import NullPool
from starlette.concurrency import run_in_threadpool

from paisa360_api.persistence.database import runtime_connect_args, runtime_database_url

SESSION_SECONDS = 1800
NO_STORE = {"Cache-Control": "no-store"}
router = APIRouter(prefix="/auth", include_in_schema=False)


sessions = Table(
    "owner_sessions",
    MetaData(schema="paisa360_auth"),
    Column("digest", String(64), primary_key=True),
    Column("owner", Uuid(as_uuid=False).with_variant(String(36), "sqlite"), nullable=False),
    Column("expires", BigInteger, nullable=False),
)


class Credentials(BaseModel):
    email: Annotated[str, Field(min_length=3, max_length=254)]
    password: Annotated[SecretStr, Field(min_length=1, max_length=1024)]


class SessionGrant(BaseModel):
    token: str
    expires_in: int


@dataclass(frozen=True)
class OwnerAuth:
    url: str
    publishable_key: str = field(repr=False)
    owner_id: UUID
    store_path: str | None
    engine: Engine = field(init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        if self.store_path is None:
            engine = create_engine(
                runtime_database_url(),
                connect_args=runtime_connect_args(),
                pool_pre_ping=True,
                hide_parameters=True,
            )
        else:
            engine = create_engine(
                URL.create("sqlite", database=self.store_path),
                poolclass=NullPool,
                execution_options={"schema_translate_map": {"paisa360_auth": None}},
                hide_parameters=True,
            )
        object.__setattr__(self, "engine", engine)

    @classmethod
    def from_env(cls) -> OwnerAuth | None:
        url = os.getenv("SUPABASE_URL")
        key = os.getenv("SUPABASE_PUBLISHABLE_KEY")
        owner = os.getenv("PAISA360_OWNER_ID")
        path = os.getenv("PAISA360_SESSION_DB")
        hosted = os.getenv("APP_ENV", "e0") in {"e2", "e3"}
        if not hosted and not any((url, key, owner, path)):
            return None
        if not (url and key and owner):
            raise ValueError("Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and PAISA360_OWNER_ID.")
        if hosted and path:
            raise ValueError("Hosted sessions use DATABASE_URL. Unset PAISA360_SESSION_DB.")
        if not hosted and not path:
            raise ValueError("Set PAISA360_SESSION_DB for local owner sessions.")
        origin = urlsplit(url)
        if (
            not origin.hostname
            or origin.username is not None
            or origin.scheme not in {"http", "https"}
            or origin.path not in {"", "/"}
            or origin.query
            or origin.fragment
            or (
                origin.scheme != "https"
                and (
                    os.getenv("APP_ENV", "e0") != "e0"
                    or origin.hostname not in {"localhost", "127.0.0.1", "::1"}
                )
            )
        ):
            raise ValueError("SUPABASE_URL must be an HTTPS origin or an E0 loopback HTTP origin.")
        if not key.startswith("sb_publishable_"):
            raise ValueError("SUPABASE_PUBLISHABLE_KEY must be a publishable key.")
        return cls(url.rstrip("/"), key, UUID(owner), path or None)

    def verify_password(self, credentials: Credentials) -> None:
        request = ProviderRequest(
            f"{self.url}/auth/v1/token?grant_type=password",
            data=json.dumps(
                {"email": credentials.email, "password": credentials.password.get_secret_value()}
            ).encode(),
            headers={"apikey": self.publishable_key, "Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urlopen(request, timeout=5) as response:
                user = json.load(response)["user"]
                if (
                    UUID(user["id"]) != self.owner_id
                    or not user.get("email_confirmed_at")
                    or user.get("is_anonymous")
                ):
                    raise HTTPException(status_code=401)
        except HTTPError as exc:
            exc.close()
            status = 429 if exc.code == 429 else 401 if exc.code in {400, 401, 403, 422} else 503
            raise HTTPException(status_code=status) from None
        except URLError, TimeoutError, ValueError, TypeError, KeyError:
            raise HTTPException(status_code=503) from None

    @contextmanager
    def transaction(self) -> Iterator[Connection]:
        try:
            with self.engine.begin() as connection:
                if self.store_path is not None:
                    # Preserve the existing SQLite file format and concurrent first-use behavior.
                    connection.exec_driver_sql(
                        "CREATE TABLE IF NOT EXISTS owner_sessions "
                        "(digest TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL)"
                    )
                yield connection
        except SQLAlchemyError:
            raise HTTPException(status_code=503) from None

    def issue(self, previous: str | None) -> SessionGrant:
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        with self.transaction() as connection:
            connection.execute(sessions.delete().where(sessions.c.expires <= now))
            if previous is not None:
                connection.execute(
                    sessions.delete().where(
                        sessions.c.digest == digest(previous),
                        sessions.c.owner == str(self.owner_id),
                    )
                )
            connection.execute(
                sessions.insert().values(
                    digest=digest(token), owner=str(self.owner_id), expires=now + SESSION_SECONDS
                )
            )
        return SessionGrant(token=token, expires_in=SESSION_SECONDS)

    def is_active(self, token: str) -> bool:
        with self.transaction() as connection:
            return (
                connection.scalar(
                    select(sessions.c.digest).where(
                        sessions.c.digest == digest(token),
                        sessions.c.owner == str(self.owner_id),
                        sessions.c.expires > int(time.time()),
                    )
                )
                is not None
            )

    def revoke(self, token: str) -> None:
        with self.transaction() as connection:
            connection.execute(
                sessions.delete().where(
                    sessions.c.digest == digest(token), sessions.c.owner == str(self.owner_id)
                )
            )

    async def resolve_owner(self, request: Request) -> UUID | None:
        token = session_token(request)
        if token is not None and await run_in_threadpool(self.is_active, token):
            return self.owner_id
        return None


def digest(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def session_token(request: Request) -> str | None:
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() == "bearer" and re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        return token
    return None


def get_auth(request: Request) -> OwnerAuth:
    auth: OwnerAuth | None = request.app.state.owner_auth
    if auth is None:
        raise HTTPException(status_code=503)
    return auth


@router.post("/session")
def sign_in(credentials: Credentials, request: Request, response: Response) -> SessionGrant:
    auth = get_auth(request)
    auth.verify_password(credentials)
    response.headers.update(NO_STORE)
    return auth.issue(session_token(request))


@router.get("/session", status_code=204)
async def check_session(request: Request) -> Response:
    if await get_auth(request).resolve_owner(request) is None:
        raise HTTPException(status_code=401)
    return Response(status_code=204, headers=NO_STORE)


@router.delete("/session", status_code=204)
def sign_out(request: Request) -> Response:
    auth = get_auth(request)
    token = session_token(request)
    if token is not None:
        auth.revoke(token)
    return Response(status_code=204, headers=NO_STORE)
