"""Verify PostgreSQL rejects overlapping writes with the same provider key."""

import asyncio
import os
from uuid import UUID

from check_migrations import LEGACY_ACCOUNT, OWNER, runtime_url
from psycopg.errors import UniqueViolation
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncEngine

from paisa360_api.persistence.database import runtime_engine

WINNER = UUID(int=4601)
CONTENDER = UUID(int=4602)
SCOPE = {"owner": OWNER, "account": LEGACY_ACCOUNT, "external_id": "synthetic-racing-provider-id"}
INSERT_OBSERVATION = text("""
    INSERT INTO paisa360.provider_observations
        (id, owner_id, account_id, external_id, effective_date, currency, original_amount, status)
    VALUES (:id, :owner, :account, :external_id, '2026-01-05', 'USD', -12, 'posted')
""")


async def competing_insert(engine: AsyncEngine, ready: asyncio.Future[int]) -> None:
    try:
        async with engine.begin() as connection:
            await connection.exec_driver_sql("SET LOCAL statement_timeout = '15s'")
            ready.set_result(
                (await connection.exec_driver_sql("SELECT pg_backend_pid()")).scalar_one()
            )
            await connection.execute(INSERT_OBSERVATION, {**SCOPE, "id": CONTENDER})
    except IntegrityError as error:
        if (
            not isinstance(error.orig, UniqueViolation)
            or error.orig.diag.constraint_name != "provider_observations_source_key"
        ):
            raise
    else:
        raise AssertionError("PostgreSQL accepted an overlapping duplicate provider ID.")


async def verify() -> None:
    engine = runtime_engine()
    try:
        ready: asyncio.Future[int] = asyncio.get_running_loop().create_future()
        async with asyncio.TaskGroup() as tasks, engine.begin() as winner:
            winner_pid = (await winner.exec_driver_sql("SELECT pg_backend_pid()")).scalar_one()
            await winner.execute(INSERT_OBSERVATION, {**SCOPE, "id": WINNER})
            tasks.create_task(competing_insert(engine, ready))
            async with asyncio.timeout(10):
                contender_pid = await ready
                while not await winner.scalar(
                    text("SELECT :winner = ANY(pg_blocking_pids(:contender))"),
                    {"winner": winner_pid, "contender": contender_pid},
                ):
                    await asyncio.sleep(0.05)
                # Commit releases the competing insert, which must then fail at the unique index.

        async with engine.connect() as connection:
            ids = (
                await connection.scalars(
                    text("""
                        SELECT id FROM paisa360.provider_observations
                        WHERE owner_id = :owner AND account_id = :account AND external_id = :external_id
                    """),
                    SCOPE,
                )
            ).all()
            if ids != [WINNER]:
                raise AssertionError(
                    "The competing writes did not leave exactly the committed row."
                )
        print("PASS TC-DB-003 competing provider inserts blocked and committed exactly one row")
    finally:
        await engine.dispose()


if __name__ == "__main__":
    target = os.environ["MIGRATION_DATABASE_URL"]
    if make_url(target).database != "paisa360_migration_test":
        raise ValueError("Use the disposable paisa360_migration_test database.")
    os.environ["DATABASE_URL"] = runtime_url(target)
    asyncio.run(verify(), loop_factory=asyncio.SelectorEventLoop)
