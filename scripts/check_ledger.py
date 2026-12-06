"""Synthetic PostgreSQL checks for TC-LED-001 through TC-LED-004."""

import asyncio
import os
from collections import Counter
from dataclasses import replace
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID

from check_migrations import runtime_url
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError

from paisa360_api.modules.ledger.application.posting import (
    reverse_journal,
    settle_card,
    transfer_currency,
)
from paisa360_api.modules.ledger.domain.entities import JournalEntry, Posting
from paisa360_api.modules.ledger.domain.rules import InvalidJournal
from paisa360_api.persistence.database import runtime_engine, session_factory
from paisa360_api.persistence.models import AuditLog, FxRate, LedgerAccount
from paisa360_api.persistence.unit_of_work import unit_of_work_factory

OWNER = UUID(int=1)  # Created by check_repositories.py.
USD_CASH, CARD, INR_CASH, USD_CLEAR, INR_CLEAR, EXPENSE = (
    UUID(int=i) for i in (11, 43, 44, 45, 46, 47)
)
QUOTE = UUID(int=48)
DATE = date(2026, 1, 5)


async def verify() -> None:
    engine = runtime_engine()
    sessions = session_factory(engine)
    open_uow = unit_of_work_factory(sessions)
    try:
        async with sessions.begin() as session:
            session.add_all(
                [
                    LedgerAccount(
                        id=account, owner_id=OWNER, name=name, currency=currency, kind=kind
                    )
                    for account, name, currency, kind in (
                        (CARD, "Synthetic card", "USD", "liability"),
                        (INR_CASH, "Synthetic INR cash", "INR", "asset"),
                        (USD_CLEAR, "Synthetic USD clearing", "USD", "clearing"),
                        (INR_CLEAR, "Synthetic INR clearing", "INR", "clearing"),
                        (EXPENSE, "Synthetic expense", "USD", "expense"),
                    )
                ]
            )
            session.add(
                FxRate(
                    id=QUOTE,
                    base_currency="USD",
                    quote_currency="INR",
                    rate=Decimal("83.125"),
                    source="synthetic",
                    effective_at=datetime(2026, 1, 5, tzinfo=UTC),
                )
            )

        posted = JournalEntry(
            UUID(int=51),
            OWNER,
            DATE,
            (Posting(EXPENSE, "USD", Decimal(40)), Posting(CARD, "USD", Decimal(-40))),
        )
        invalid = (
            replace(posted, postings=(posted.postings[0], Posting(CARD, "USD", Decimal(-39)))),
            replace(
                posted,
                postings=(posted.postings[0], Posting(INR_CASH, "INR", Decimal(-40))),
                fx_rate_id=QUOTE,
            ),
            replace(
                posted,
                postings=(
                    Posting(EXPENSE, "USD", Decimal("0.000000001")),
                    Posting(CARD, "USD", Decimal("-0.000000001")),
                ),
            ),
        )
        async with open_uow() as uow:
            for entry in invalid:
                try:
                    await uow.journals.append(entry)
                except InvalidJournal:
                    pass
                else:
                    raise AssertionError("An invalid journal was accepted.")
                assert await uow.journals.get(owner_id=OWNER, entry_id=entry.id) is None
            await uow.journals.append(posted)
            await uow.commit()
        print("PASS TC-LED-001 balance, per-currency balance and posting precision")

        async with open_uow() as uow:
            settlement = await settle_card(
                uow.journals,
                entry_id=UUID(int=52),
                owner_id=OWNER,
                effective_date=DATE,
                cash_id=USD_CASH,
                card_id=CARD,
                amount=Decimal(40),
            )
            await uow.commit()
        assert set(settlement.postings) == {
            Posting(CARD, "USD", Decimal(40)),
            Posting(USD_CASH, "USD", Decimal(-40)),
        }
        print("PASS TC-LED-002 card liability settled with no expense posting")

        async with open_uow() as uow:
            transfer = await transfer_currency(
                uow.journals,
                entry_id=UUID(int=53),
                owner_id=OWNER,
                effective_date=DATE,
                source_id=USD_CASH,
                target_id=INR_CASH,
                source_clearing_id=USD_CLEAR,
                target_clearing_id=INR_CLEAR,
                quote_id=QUOTE,
                amount=Decimal(1),
            )
            await uow.commit()
        assert set(transfer.postings) == {
            Posting(USD_CASH, "USD", Decimal(-1)),
            Posting(USD_CLEAR, "USD", Decimal(1)),
            Posting(INR_CASH, "INR", Decimal("83.12")),
            Posting(INR_CLEAR, "INR", Decimal("-83.12")),
        }
        async with open_uow() as uow:
            saved = await uow.journals.get(owner_id=OWNER, entry_id=transfer.id)
            assert saved is not None and saved.fx_rate_id == QUOTE
        print("PASS TC-LED-003 per-currency clearing, rounding and persisted historical quote")

        replacement = replace(
            posted,
            id=UUID(int=55),
            postings=(Posting(EXPENSE, "USD", Decimal(39)), Posting(CARD, "USD", Decimal(-39))),
        )
        async with open_uow() as uow:
            reversal = await reverse_journal(
                uow.journals,
                owner_id=OWNER,
                original_id=posted.id,
                reversal_id=UUID(int=54),
                effective_date=DATE,
                replacement=replacement,
            )
            await uow.commit()
        async with open_uow() as uow:
            original = await uow.journals.get(owner_id=OWNER, entry_id=posted.id)
            offset = await uow.journals.get(owner_id=OWNER, entry_id=reversal.id)
            corrected = await uow.journals.get(owner_id=OWNER, entry_id=replacement.id)
            assert original is not None and set(original.postings) == set(posted.postings)
            assert offset is not None and offset.reverses_entry_id == posted.id
            assert corrected is not None and corrected.replaces_entry_id == posted.id
            assert Counter(offset.postings) == Counter(
                replace(posting, amount=posting.amount.copy_negate())
                for posting in original.postings
            )
        try:
            async with open_uow() as uow:
                await reverse_journal(
                    uow.journals,
                    owner_id=OWNER,
                    original_id=posted.id,
                    reversal_id=UUID(int=56),
                    effective_date=DATE,
                )
                await uow.commit()
        except IntegrityError:
            pass
        else:
            raise AssertionError("A duplicate reversal was accepted.")
        async with sessions() as session:
            audits = (
                await session.scalars(select(AuditLog).where(AuditLog.owner_id == OWNER))
            ).all()
            assert {(row.action, row.entity_id, row.actor_id) for row in audits} == {
                ("reversal", reversal.id, OWNER),
                ("replacement", replacement.id, OWNER),
            }
        print("PASS TC-LED-004 original preserved, opposite postings and audited correction links")
    finally:
        await engine.dispose()


if __name__ == "__main__":
    target = os.environ["MIGRATION_DATABASE_URL"]
    if make_url(target).database != "paisa360_migration_test":
        raise ValueError("Use the disposable paisa360_migration_test database.")
    os.environ["DATABASE_URL"] = runtime_url(target)
    asyncio.run(verify(), loop_factory=asyncio.SelectorEventLoop)
