"""Verify synthetic balance freshness, history and valuation on PostgreSQL."""

import asyncio
import os
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from check_migrations import runtime_url
from sqlalchemy.engine import make_url

from paisa360_api.modules.accounts.application.balances import read_balance, record_balance
from paisa360_api.modules.accounts.domain.balances import BalanceReport
from paisa360_api.persistence.database import runtime_engine, session_factory
from paisa360_api.persistence.models import Account, FxRate
from paisa360_api.persistence.unit_of_work import unit_of_work_factory

OWNER, OTHER, ACCOUNT, EMPTY, QUOTE = (UUID(int=i) for i in (1, 2, 451, 452, 453))
FIRST = datetime(2026, 1, 5, tzinfo=UTC)
HOUR = timedelta(hours=1)
DAY = timedelta(days=1)


async def verify() -> None:
    engine = runtime_engine()
    sessions = session_factory(engine)
    open_uow = unit_of_work_factory(sessions)
    try:
        async with sessions.begin() as session:
            session.add_all(
                [
                    Account(
                        id=ACCOUNT, owner_id=OWNER, name="Synthetic balance account", currency="USD"
                    ),
                    Account(
                        id=EMPTY, owner_id=OWNER, name="Synthetic missing account", currency="INR"
                    ),
                    FxRate(
                        id=QUOTE,
                        base_currency="USD",
                        quote_currency="INR",
                        rate=Decimal("83.125"),
                        source="synthetic-snapshot-quote",
                        effective_at=FIRST - DAY,
                    ),
                ]
            )

        first = BalanceReport(OWNER, ACCOUNT, "USD", Decimal(1), FIRST, FIRST, "synthetic", QUOTE)
        correction = replace(first, amount=Decimal(2), observed_at=FIRST + HOUR)
        latest = replace(
            first,
            amount=Decimal(0),
            effective_at=FIRST + DAY,
            observed_at=FIRST + DAY + HOUR,
            fx_rate_id=None,
        )

        async with open_uow() as uow:
            original = await record_balance(uow.balances, first)
            assert (await record_balance(uow.balances, first)).id == original.id
            try:
                await record_balance(uow.balances, replace(first, amount=Decimal(22)))
            except ValueError:
                pass
            else:
                raise AssertionError("The original report was overwritten.")
            await record_balance(uow.balances, correction)
            await record_balance(uow.balances, latest)
            await uow.commit()

        async with open_uow() as uow:
            history = await uow.balances.history(owner_id=OWNER, account_id=ACCOUNT, limit=3)
            assert [row.report.amount for row in history] == [Decimal(0), Decimal(2), Decimal(1)]
            assert await uow.balances.history(owner_id=OTHER, account_id=ACCOUNT, limit=3) == ()

            historic = await read_balance(
                uow.accounts,
                uow.balances,
                owner_id=OWNER,
                account_id=ACCOUNT,
                as_of=FIRST,
                max_age=DAY,
                valuation_currency="INR",
            )
            assert historic is not None and historic.status == "fresh"
            assert historic.valuation_status == "converted" and historic.valued_amount == Decimal(
                "83.12"
            )
            assert historic.snapshot is not None and historic.snapshot.quote is not None
            assert historic.snapshot.quote.id == QUOTE
            assert historic.snapshot.report.source == "synthetic"

            at_threshold = await read_balance(
                uow.accounts,
                uow.balances,
                owner_id=OWNER,
                account_id=ACCOUNT,
                as_of=FIRST + DAY + HOUR,
                max_age=HOUR,
                valuation_currency="INR",
            )
            assert at_threshold is not None and at_threshold.status == "fresh"
            assert (
                at_threshold.snapshot is not None
                and at_threshold.snapshot.report.amount == Decimal(0)
            )
            assert (
                at_threshold.valued_amount is None
                and at_threshold.valuation_status == "missing_quote"
            )
            print(
                "PASS TC-FX-002 historical quote conversion, absent quote returns no numeric valuation"
            )

            current = await read_balance(
                uow.accounts,
                uow.balances,
                owner_id=OWNER,
                account_id=ACCOUNT,
                as_of=FIRST + DAY + HOUR * 2,
                max_age=HOUR,
            )
            assert current is not None and current.status == "stale"
            assert current.valued_amount == Decimal(0) and current.original_currency == "USD"

            missing = await read_balance(
                uow.accounts,
                uow.balances,
                owner_id=OWNER,
                account_id=EMPTY,
                as_of=FIRST,
                max_age=DAY,
            )
            assert missing is not None and missing.status == "missing"
            assert missing.snapshot is None and missing.valued_amount is None
            assert missing.original_currency == "INR"

            unauthorized = await read_balance(
                uow.accounts,
                uow.balances,
                owner_id=OTHER,
                account_id=ACCOUNT,
                as_of=FIRST,
                max_age=DAY,
            )
            assert unauthorized is None
            print(
                "PASS TC-FE-002 balance contract retains history and separates stale, missing and reported zero"
            )
    finally:
        await engine.dispose()


if __name__ == "__main__":
    target = os.environ["MIGRATION_DATABASE_URL"]
    if make_url(target).database != "paisa360_migration_test":
        raise ValueError("Use the disposable paisa360_migration_test database.")
    os.environ["DATABASE_URL"] = runtime_url(target)
    asyncio.run(verify(), loop_factory=asyncio.SelectorEventLoop)
