"""Supabase password verification and revocable Paisa360 sessions."""

from __future__ import annotations

import json
import os
import re
import secrets
import sqlite3
import time
from contextlib import closing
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
from starlette.concurrency import run_in_threadpool

SESSION_SECONDS = 1800
NO_STORE = {"Cache-Control": "no-store"}
router = APIRouter(prefix="/auth", include_in_schema=False)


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
    store_path: str

    @classmethod
    def from_env(cls) -> OwnerAuth | None:
        url = os.getenv("SUPABASE_URL")
        key = os.getenv("SUPABASE_PUBLISHABLE_KEY")
        owner = os.getenv("PAISA360_OWNER_ID")
        path = os.getenv("PAISA360_SESSION_DB")
        if not any((url, key, owner, path)):
            return None
        if not (url and key and owner and path):
            raise ValueError("Set all four Paisa360 authentication environment variables.")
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
        return cls(url.rstrip("/"), key, UUID(owner), path)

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

    def connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.store_path)
        try:
            connection.execute(
                "CREATE TABLE IF NOT EXISTS owner_sessions "
                "(digest TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL)"
            )
        except BaseException:
            connection.close()
            raise
        return connection

    def issue(self, previous: str | None) -> SessionGrant:
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        with closing(self.connect()) as connection, connection:
            connection.execute("DELETE FROM owner_sessions WHERE expires <= ?", (now,))
            if previous is not None:
                connection.execute(
                    "DELETE FROM owner_sessions WHERE digest = ?", (digest(previous),)
                )
            connection.execute(
                "INSERT INTO owner_sessions VALUES (?, ?, ?)",
                (digest(token), str(self.owner_id), now + SESSION_SECONDS),
            )
        return SessionGrant(token=token, expires_in=SESSION_SECONDS)

    def is_active(self, token: str) -> bool:
        with closing(self.connect()) as connection:
            return (
                connection.execute(
                    "SELECT 1 FROM owner_sessions WHERE digest = ? AND owner = ? AND expires > ?",
                    (digest(token), str(self.owner_id), int(time.time())),
                ).fetchone()
                is not None
            )

    def revoke(self, token: str) -> None:
        with closing(self.connect()) as connection, connection:
            connection.execute("DELETE FROM owner_sessions WHERE digest = ?", (digest(token),))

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
