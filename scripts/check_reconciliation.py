"""Synthetic PostgreSQL verification of reconciliation and spend classification."""

import asyncio
import os
from dataclasses import replace
from datetime import date
from decimal import Decimal
from uuid import UUID

from check_migrations import runtime_url
from sqlalchemy import select
from sqlalchemy.engine import make_url

from paisa360_api.modules.transactions.application.reconciliation import reconcile_observations
from paisa360_api.modules.transactions.domain.entities import (
    Observation,
    ReconciliationResult,
    SourceKey,
)
from paisa360_api.persistence.database import runtime_engine, session_factory
from paisa360_api.persistence.models import Account, ProviderObservation, Transaction
from paisa360_api.persistence.unit_of_work import unit_of_work_factory

OWNER = UUID(int=1)
OTHER = UUID(int=2)
CASH, CARD, OTHER_CASH = (UUID(int=i) for i in (441, 442, 443))
DATE = date(2026, 1, 5)


async def verify() -> None:
    engine = runtime_engine()
    sessions = session_factory(engine)
    open_uow = unit_of_work_factory(sessions)
    try:
        async with sessions.begin() as session:
            session.add_all(
                [
                    Account(id=CASH, owner_id=OWNER, name="Synthetic cash", currency="USD"),
                    Account(id=CARD, owner_id=OWNER, name="Synthetic card", currency="USD"),
                    Account(
                        id=OTHER_CASH, owner_id=OTHER, name="Synthetic other cash", currency="USD"
                    ),
                ]
            )

        async def ingest(
            *observations: Observation, owner_id: UUID = OWNER
        ) -> tuple[ReconciliationResult, ...]:
            async with open_uow() as uow:
                result = await reconcile_observations(
                    uow.reconciliation, owner_id=owner_id, observations=observations
                )
                await uow.commit()
                return result

        pending = Observation(
            SourceKey(CARD, "pending-purchase"), DATE, "USD", Decimal(-39), "pending"
        )
        posted = Observation(
            SourceKey(CARD, "posted-purchase"),
            DATE,
            "USD",
            Decimal(-40),
            "posted",
            pending_external_id=pending.key.external_id,
        )
        (waiting,) = await ingest(posted)
        assert waiting.canonical_id is None and waiting.review_reason == "pending_reference_missing"
        pending_match, posted_match = await ingest(pending, posted)
        assert pending_match.canonical_id == posted_match.canonical_id
        assert posted_match.canonical_id is not None and posted_match.review_reason is None
        replay_a, replay_b = await asyncio.gather(ingest(pending, posted), ingest(pending, posted))
        assert replay_a == replay_b == (pending_match, posted_match)

        same_id = Observation(SourceKey(CASH, "same-id"), DATE, "USD", Decimal(9), "pending")
        same_id_posted = replace(same_id, status="posted", amount=Decimal(10))
        await ingest(same_id)
        (promoted,) = await ingest(same_id_posted)
        assert (await ingest(same_id))[0] == promoted
        async with sessions() as session:
            promoted_source = await session.get(ProviderObservation, promoted.observation_id)
            assert (
                promoted_source is not None
                and promoted_source.previous_pending_amount == Decimal(9)
            )
        (isolated,) = await ingest(
            replace(same_id_posted, key=SourceKey(OTHER_CASH, "same-id")), owner_id=OTHER
        )
        assert isolated.canonical_id is not None and isolated.canonical_id != promoted.canonical_id
        print("PASS TC-DB-003 replay, concurrent imports, pending matches and source provenance")

        outgoing = Observation(
            SourceKey(CASH, "settlement-out"),
            DATE,
            "USD",
            Decimal(-40),
            "posted",
            intent="transfer",
            related=SourceKey(CARD, "settlement-in"),
        )
        incoming = Observation(
            SourceKey(CARD, "settlement-in"),
            DATE,
            "USD",
            Decimal(40),
            "posted",
            intent="transfer",
            related=outgoing.key,
        )
        (unmatched,) = await ingest(outgoing)
        assert (
            unmatched.review_reason == "transfer_reference_missing"
            and unmatched.canonical_id is None
        )
        (matched,) = await ingest(incoming)
        assert matched.canonical_id is not None
        assert (await ingest(outgoing))[0].canonical_id == matched.canonical_id

        mismatch_out = replace(
            outgoing, key=SourceKey(CASH, "mismatch-out"), related=SourceKey(CARD, "mismatch-in")
        )
        mismatch_in = replace(
            incoming,
            key=SourceKey(CARD, "mismatch-in"),
            related=mismatch_out.key,
            amount=Decimal(41),
        )
        invalid_pair = await ingest(mismatch_out, mismatch_in)
        assert all(
            r.canonical_id is None and r.review_reason == "transfer_reference_mismatch"
            for r in invalid_pair
        )

        refund = Observation(
            SourceKey(CARD, "refund"),
            DATE,
            "USD",
            Decimal(15),
            "posted",
            intent="refund",
            related=posted.key,
        )
        over_refund = replace(refund, key=SourceKey(CARD, "over-refund"), amount=Decimal(26))
        (credited,) = await ingest(refund)
        (held,) = await ingest(over_refund)
        assert credited.canonical_id is not None
        assert held.canonical_id is None and held.review_reason == "refund_reference_mismatch"
        (conflict,) = await ingest(replace(posted, amount=Decimal(-70)))
        assert (
            conflict.review_reason == "source_conflict"
            and conflict.canonical_id == posted_match.canonical_id
        )

        async with sessions() as session:
            transactions = (
                await session.scalars(
                    select(Transaction).where(
                        Transaction.owner_id == OWNER, Transaction.account_id.in_((CASH, CARD))
                    )
                )
            ).all()
            assert len(transactions) == 4
            assert sum(row.amount for row in transactions if row.kind == "expense") == Decimal(25)
            settlement = next(row for row in transactions if row.kind == "transfer")
            assert (settlement.account_id, settlement.destination_account_id) == (CASH, CARD)
            refund_row = next(row for row in transactions if row.refund_of_id is not None)
            assert refund_row.refund_of_id == posted_match.canonical_id
        print(
            "PASS TC-LED-002 transfers add zero spend, refunds offset expense, mismatches held for review"
        )
    finally:
        await engine.dispose()


if __name__ == "__main__":
    target = os.environ["MIGRATION_DATABASE_URL"]
    if make_url(target).database != "paisa360_migration_test":
        raise ValueError("Use the disposable paisa360_migration_test database.")
    os.environ["DATABASE_URL"] = runtime_url(target)
    asyncio.run(verify(), loop_factory=asyncio.SelectorEventLoop)
