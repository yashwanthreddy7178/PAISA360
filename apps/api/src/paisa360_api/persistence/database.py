"""PostgreSQL engines and transaction-scoped SQLAlchemy sessions."""

from __future__ import annotations

import os

from sqlalchemy import Engine, create_engine
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import ArgumentError
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.pool import Pool


def _postgres_url(variable: str) -> URL:
    raw_url = os.environ.get(variable)
    if not raw_url:
        raise ValueError(f"{variable} must contain a PostgreSQL connection URL.")
    try:
        url = make_url(raw_url)
    except ArgumentError:
        raise ValueError(f"{variable} must contain a PostgreSQL connection URL.") from None
    if url.drivername not in {"postgresql", "postgresql+psycopg", "postgres"}:
        raise ValueError(f"{variable} must use PostgreSQL with psycopg.")
    return url.set(drivername="postgresql+psycopg")


def migration_engine(*, poolclass: type[Pool]) -> Engine:
    return create_engine(
        _postgres_url("MIGRATION_DATABASE_URL"),
        poolclass=poolclass,
        hide_parameters=True,
    )


def runtime_database_url() -> URL:
    return _postgres_url("DATABASE_URL")


def runtime_connect_args() -> dict[str, object]:
    # Hosted environments reach PostgreSQL through Supabase's transaction pooler, which can
    # run each transaction on a different server connection. A statement psycopg prepared
    # on one connection doesn't exist on the next, so don't prepare any.
    return {"prepare_threshold": None}


def runtime_engine() -> AsyncEngine:
    return create_async_engine(
        runtime_database_url(),
        connect_args=runtime_connect_args(),
        hide_parameters=True,
        pool_pre_ping=True,
    )


def session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    """Use factory.begin() at the unit-of-work boundary."""
    return async_sessionmaker(engine, expire_on_commit=False)
