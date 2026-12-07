"""Verify TC-DB-001 in an empty, disposable PostgreSQL database."""

import argparse
import asyncio
import os
from pathlib import Path
from uuid import UUID

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import Connection, inspect, text
from sqlalchemy.engine import make_url
from sqlalchemy.pool import NullPool

from paisa360_api.persistence.database import migration_engine, runtime_engine, session_factory
from paisa360_api.persistence.models import Account, Base

ROOT = Path(__file__).resolve().parents[1]
OWNER = UUID("10000000-0000-4000-8000-000000000041")
LEGACY_ACCOUNT = UUID(int=4101)
LEGACY_OBSERVATION = UUID(int=4102)
LEGACY_TRANSACTION = UUID(int=4103)
# Stands in for the hosted runtime login. It holds no privileges except paisa360_api.
RUNTIME_ROLE = "paisa360_runtime"


def runtime_url(target: str) -> str:
    """Connect to the disposable database as the runtime role, as a hosted API does."""
    url = make_url(target).update_query_dict({"options": f"-c role={RUNTIME_ROLE}"})
    return url.render_as_string(hide_password=False)


async def check_sessions() -> UUID:
    engine = runtime_engine()
    sessions = session_factory(engine)
    try:
        async with sessions.begin() as session:
            account = Account(owner_id=OWNER, name="Synthetic migration account", currency="USD")
            session.add(account)
            await session.flush()
        async with sessions() as session:
            stored = await session.get(Account, account.id)
            if stored is None or stored.owner_id != OWNER:
                raise AssertionError("The committed synthetic account is missing.")
        return account.id
    finally:
        await engine.dispose()


def check_orm_schema(connection: Connection) -> None:
    schema = inspect(connection)
    tables = set(schema.get_table_names(schema="paisa360"))
    if tables != {table.name for table in Base.metadata.sorted_tables}:
        raise AssertionError("ORM and database table names differ.")
    for table in Base.metadata.sorted_tables:
        columns = schema.get_columns(table.name, schema="paisa360")
        actual = {column["name"]: column["nullable"] for column in columns}
        expected = {column.name: column.nullable for column in table.columns}
        if actual != expected:
            raise AssertionError(f"ORM and database columns differ for {table.name}.")


def check_api_role(connection: Connection) -> None:
    """Every table needs RLS, the API role's privileges and its policy, or the API fails there."""
    unreachable = (
        connection.exec_driver_sql("""
        SELECT n.nspname || '.' || c.relname
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname IN ('paisa360', 'paisa360_auth') AND c.relkind IN ('r', 'p')
            AND NOT (
                c.relrowsecurity
                AND has_table_privilege('paisa360_api', c.oid, 'SELECT')
                AND has_table_privilege('paisa360_api', c.oid, 'INSERT')
                AND EXISTS (
                    SELECT FROM pg_policies p
                    WHERE p.schemaname = n.nspname AND p.tablename = c.relname
                        AND 'paisa360_api' = ANY (p.roles)
                )
            )
        ORDER BY 1
    """)
        .scalars()
        .all()
    )
    if unreachable:
        raise AssertionError(f"Grant paisa360_api access and add its policy: {unreachable}.")
    if connection.exec_driver_sql(
        "SELECT has_table_privilege('paisa360_api', 'paisa360.audit_logs', 'UPDATE, DELETE')"
    ).scalar_one():
        raise AssertionError("The API role can rewrite audit records.")


def provision_runtime(connection: Connection) -> None:
    """Make the one-time grant each environment makes (docs/hosted-environments.md)."""
    connection.exec_driver_sql(f"CREATE ROLE {RUNTIME_ROLE} NOLOGIN")
    connection.exec_driver_sql(f"GRANT paisa360_api TO {RUNTIME_ROLE}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--empty", action="store_true", help="Verify a direct upgrade from an empty schema."
    )
    args = parser.parse_args()
    target = os.environ["MIGRATION_DATABASE_URL"]
    if make_url(target).database != "paisa360_migration_test":
        raise ValueError("Use an empty database named paisa360_migration_test.")
    os.environ["DATABASE_URL"] = target
    config = Config(ROOT / "apps/api/alembic.ini")
    engine = migration_engine(poolclass=NullPool)
    try:
        with engine.begin() as connection:
            # Minimal Supabase prerequisites for the disposable PostgreSQL service.
            connection.exec_driver_sql("CREATE ROLE anon NOLOGIN")
            connection.exec_driver_sql("CREATE ROLE authenticated NOLOGIN")
            connection.exec_driver_sql("CREATE ROLE service_role NOLOGIN")
            connection.exec_driver_sql("CREATE SCHEMA auth")
            connection.exec_driver_sql("CREATE TABLE auth.users (id uuid PRIMARY KEY)")
            connection.execute(text("INSERT INTO auth.users VALUES (:id)"), {"id": OWNER})

        if args.empty:
            command.upgrade(config, "head")
            with engine.begin() as connection:
                check_orm_schema(connection)
                check_api_role(connection)
                provision_runtime(connection)
                version = connection.exec_driver_sql(
                    "SELECT version_num FROM paisa360_migrations.alembic_version"
                ).scalar_one()
                if version != ScriptDirectory.from_config(config).get_current_head():
                    raise AssertionError(f"Unexpected migration revision {version}.")
                if connection.exec_driver_sql("SELECT count(*) FROM paisa360.users").scalar_one():
                    raise AssertionError("An empty upgrade unexpectedly created application users.")
            print("PASS TC-DB-001 direct empty-database upgrade to head, ORM parity and API grants")
            return

        command.upgrade(config, "0001_core_schema")
        with engine.begin() as connection:
            ids = {
                "owner": OWNER,
                "account": LEGACY_ACCOUNT,
                "obs": LEGACY_OBSERVATION,
                "txn": LEGACY_TRANSACTION,
            }
            connection.execute(text("INSERT INTO paisa360.users (id) VALUES (:owner)"), ids)
            connection.execute(
                text("""
                INSERT INTO paisa360.accounts (id, owner_id, name, currency)
                VALUES (:account, :owner, 'Synthetic legacy account', 'USD')
            """),
                ids,
            )
            connection.execute(
                text("""
                INSERT INTO paisa360.provider_observations
                    (id, owner_id, account_id, external_id, effective_date, currency, original_amount, status)
                VALUES (:obs, :owner, :account, 'legacy-obs', '2026-01-05', 'USD', 42, 'posted')
            """),
                ids,
            )
            connection.execute(
                text("""
                INSERT INTO paisa360.transactions
                    (id, owner_id, account_id, observation_id, effective_date, currency, amount, kind)
                VALUES (:txn, :owner, :account, :obs, '2026-01-05', 'USD', 42, 'expense')
            """),
                ids,
            )
        command.upgrade(config, "0002_reconciliation")
        with engine.begin() as connection:
            connection.execute(
                text("""
                    INSERT INTO paisa360.balance_snapshots
                        (owner_id, account_id, currency, balance, effective_at, observed_at)
                    VALUES (:owner, :account, 'USD', 42, '2026-01-05T00:00:00Z', '2026-01-05T00:00:00Z')
                """),
                ids,
            )
        command.upgrade(config, "head")
        with engine.begin() as connection:
            check_orm_schema(connection)
            canonical_id = connection.execute(
                text("SELECT canonical_id FROM paisa360.provider_observations WHERE id = :id"),
                {"id": LEGACY_OBSERVATION},
            ).scalar_one()
            if canonical_id != LEGACY_TRANSACTION:
                raise AssertionError(
                    "The migration failed to preserve existing provider provenance."
                )
            legacy_balance = connection.execute(
                text("""
                    SELECT source, balance FROM paisa360.balance_snapshots
                    WHERE owner_id = :owner AND account_id = :account
                """),
                ids,
            ).one()
            if tuple(legacy_balance) != ("legacy", 42):
                raise AssertionError("The migration failed to preserve the legacy balance.")
        print("PASS TC-DB-001 populated baseline and previous revision upgrades preserve data")

        account_id = asyncio.run(check_sessions(), loop_factory=asyncio.SelectorEventLoop)
        command.upgrade(config, "head")
        with engine.connect() as connection:
            version = connection.exec_driver_sql(
                "SELECT version_num FROM paisa360_migrations.alembic_version"
            ).scalar_one()
            if version != ScriptDirectory.from_config(config).get_current_head():
                raise AssertionError(f"Unexpected migration revision {version}.")
            name = connection.execute(
                text("SELECT name FROM paisa360.accounts WHERE owner_id = :owner AND id = :id"),
                {"owner": OWNER, "id": account_id},
            ).scalar_one()
            if name != "Synthetic migration account":
                raise AssertionError("Rerunning the upgrade altered the synthetic account.")
        print("PASS TC-DB-001 re-upgrade preserves existing data and records the revision")

        with engine.begin() as connection:
            check_api_role(connection)
            provision_runtime(connection)
        print("PASS paisa360_api has privileges and a policy on every application table")

        with engine.connect() as connection:
            checks = (ROOT / "tests/db/schema-design-checks.sql").read_text(encoding="utf-8")
            connection.exec_driver_sql(checks)
            connection.rollback()
        print("PASS TC-DB-002 and TC-DB-003 ownership and provider constraints")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
