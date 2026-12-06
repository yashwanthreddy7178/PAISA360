"""Run PostgreSQL migrations with a private, transactional version table."""

from alembic import context
from sqlalchemy.pool import NullPool

from paisa360_api.persistence.database import migration_engine

VERSION_SCHEMA = "paisa360_migrations"


def run_migrations() -> None:
    with context.begin_transaction():
        context.execute("SELECT pg_advisory_xact_lock(360, 41)")
        context.execute(f"CREATE SCHEMA IF NOT EXISTS {VERSION_SCHEMA}")
        context.execute(
            f"REVOKE ALL ON SCHEMA {VERSION_SCHEMA} FROM PUBLIC, anon, authenticated, service_role"
        )
        context.run_migrations()


if context.is_offline_mode():
    context.configure(dialect_name="postgresql", version_table_schema=VERSION_SCHEMA)
    run_migrations()
else:
    engine = migration_engine(poolclass=NullPool)
    try:
        with engine.connect() as connection:
            context.configure(connection=connection, version_table_schema=VERSION_SCHEMA)
            run_migrations()
    finally:
        engine.dispose()
