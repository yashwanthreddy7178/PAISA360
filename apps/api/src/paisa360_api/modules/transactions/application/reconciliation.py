from collections.abc import Sequence
from uuid import UUID

from paisa360_api.modules.transactions.application.ports import ReconciliationRepository
from paisa360_api.modules.transactions.domain.entities import (
    Observation,
    ReconciliationResult,
    SourceKey,
    StoredObservation,
)


async def _pending_match(
    repository: ReconciliationRepository, owner_id: UUID, posted: StoredObservation
) -> tuple[StoredObservation | None, str | None]:
    source = posted.source
    if source.pending_external_id is None:
        return None, None
    key = SourceKey(source.key.account_id, source.pending_external_id)
    pending = await repository.get(owner_id, key)
    if pending is None:
        return None, "pending_reference_missing"
    if (
        pending.source.status != "pending"
        or pending.source.amount.is_signed() != source.amount.is_signed()
        or pending.source.currency != source.currency
        or pending.review_reason == "source_conflict"
    ):
        return None, "pending_reference_mismatch"
    claims = await repository.posted_claims(owner_id, key)
    if pending.canonical_id is not None or len(claims) != 1:
        return None, "pending_reference_ambiguous"
    return pending, None


async def _transfer(
    repository: ReconciliationRepository, owner_id: UUID, current: StoredObservation
) -> None:
    source = current.source
    counterpart = await repository.get(owner_id, source.related) if source.related else None
    if counterpart is None:
        await repository.review(owner_id, current.id, "transfer_reference_missing")
        return
    other = counterpart.source
    if (
        other.status != "posted"
        or other.intent != "transfer"
        or other.related != source.key
        or counterpart.canonical_id is not None
        or counterpart.review_reason == "source_conflict"
        or other.key.account_id == source.key.account_id
        or other.currency != source.currency
        or other.amount != source.amount.copy_negate()
    ):
        await repository.review(owner_id, current.id, "transfer_reference_mismatch")
        return

    current_pending, issue = await _pending_match(repository, owner_id, current)
    other_pending, other_issue = await _pending_match(repository, owner_id, counterpart)
    if issue or other_issue:
        await repository.review(owner_id, current.id, issue or "transfer_pending_mismatch")
        return

    outgoing, incoming = (current, counterpart) if source.amount < 0 else (counterpart, current)
    transaction_id = await repository.create(
        owner_id,
        outgoing,
        "transfer",
        outgoing.source.amount.copy_abs(),
        destination_id=incoming.source.key.account_id,
    )
    for observation in (outgoing, incoming, current_pending, other_pending):
        if observation is not None:
            await repository.link(owner_id, observation.id, transaction_id)


async def _reconcile(
    repository: ReconciliationRepository, owner_id: UUID, observation: StoredObservation
) -> None:
    source = observation.source
    if source.intent == "transfer":
        await _transfer(repository, owner_id, observation)
        return

    pending, issue = await _pending_match(repository, owner_id, observation)
    if issue:
        await repository.review(owner_id, observation.id, issue)
        return
    if source.intent == "refund":
        related = await repository.get(owner_id, source.related) if source.related else None
        original = None
        if (
            related is not None
            and related.source.key.account_id == source.key.account_id
            and related.source.currency == source.currency
            and related.canonical_id is not None
            and related.review_reason != "source_conflict"
            and related.source.status == "posted"
            and related.source.intent == "activity"
            and related.source.amount < 0
        ):
            original = await repository.canonical(owner_id, related.canonical_id)
        if (
            original is None
            or original.kind != "expense"
            or source.amount <= 0
            or source.amount > await repository.refundable_amount(owner_id, original)
        ):
            await repository.review(owner_id, observation.id, "refund_reference_mismatch")
            return
        transaction_id = await repository.create(
            owner_id, observation, "expense", source.amount.copy_negate(), refund_of=original
        )
    else:
        transaction_id = await repository.create(
            owner_id,
            observation,
            "expense" if source.amount < 0 else "income",
            source.amount.copy_abs(),
        )
    await repository.link(owner_id, observation.id, transaction_id)
    if pending is not None:
        await repository.link(owner_id, pending.id, transaction_id)


async def reconcile_observations(
    repository: ReconciliationRepository, *, owner_id: UUID, observations: Sequence[Observation]
) -> tuple[ReconciliationResult, ...]:
    """Record a normalized import and reconcile it within the caller's transaction."""
    if not observations:
        return ()
    for observation in observations:
        observation.validate()
    await repository.lock_owner(owner_id)
    for observation in observations:
        await repository.record(owner_id, observation)

    order = {"activity": 0, "transfer": 1, "refund": 2}
    pending_work = await repository.unresolved(owner_id)
    for item in sorted(
        pending_work, key=lambda row: (order[row.source.intent], row.source.effective_date, row.id)
    ):
        current = await repository.get(owner_id, item.source.key)
        if current is not None and current.canonical_id is None:
            await _reconcile(repository, owner_id, current)

    results = []
    for observation in observations:
        stored = await repository.get(owner_id, observation.key)
        if stored is None:
            raise RuntimeError("Recorded observation is missing.")
        results.append(ReconciliationResult(stored.id, stored.canonical_id, stored.review_reason))
    return tuple(results)
