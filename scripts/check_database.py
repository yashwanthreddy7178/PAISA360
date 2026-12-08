"""Run the database validation suite against disposable PostgreSQL Testcontainers."""

import os
import subprocess
import sys
from pathlib import Path
from secrets import token_hex

from testcontainers.community.postgres import PostgresContainer

ROOT = Path(__file__).resolve().parents[1]


def run_database_checks(*commands: tuple[str, ...]) -> None:
    with PostgresContainer(
        "postgres:17",
        username="paisa360_test",
        password=token_hex(16),
        dbname="paisa360_migration_test",
        driver=None,
    ) as postgres:
        environment = {**os.environ, "MIGRATION_DATABASE_URL": postgres.get_connection_url()}
        for script, *arguments in commands:
            subprocess.run(
                [sys.executable, str(ROOT / "scripts" / script), *arguments],
                cwd=ROOT,
                env=environment,
                check=True,
            )


def main() -> None:
    run_database_checks(("check_migrations.py", "--empty"), ("check_hosted_sessions.py",))
    run_database_checks(
        ("check_migrations.py",),
        ("check_database_concurrency.py",),
        ("check_repositories.py",),
        ("check_ledger.py",),
        ("check_reconciliation.py",),
        ("check_balances.py",),
        ("check_finance_features.py",),
        ("check_account_list.py",),
        ("check_transaction_filters.py",),
        ("check_debts.py",),
        ("check_bill_suggestions.py",),
    )


if __name__ == "__main__":
    main()
