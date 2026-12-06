from dataclasses import replace
from datetime import UTC, date
from decimal import Decimal
from uuid import UUID

from paisa360_api.modules.ledger.application.ports import JournalRepository
from paisa360_api.modules.ledger.domain.entities import JournalEntry, LedgerAccount, Posting
from paisa360_api.modules.ledger.domain.rules import (
    InvalidJournal,
    convert_amount,
    validate_journal,
)


async def _account(journals: JournalRepository, owner_id: UUID, account_id: UUID) -> LedgerAccount:
    account = await journals.get_account(owner_id=owner_id, account_id=account_id)
    if account is None:
        raise InvalidJournal("Ledger account is unavailable.")
    return account


async def settle_card(
    journals: JournalRepository,
    *,
    entry_id: UUID,
    owner_id: UUID,
    effective_date: date,
    cash_id: UUID,
    card_id: UUID,
    amount: Decimal,
) -> JournalEntry:
    cash = await _account(journals, owner_id, cash_id)
    card = await _account(journals, owner_id, card_id)
    if cash.kind != "asset" or card.kind != "liability" or cash.currency != card.currency:
        raise InvalidJournal(
            "A card settlement requires a cash asset and a same-currency liability."
        )
    if not amount.is_finite() or amount <= 0:
        raise InvalidJournal("Settlement amount must be positive.")
    entry = JournalEntry(
        entry_id,
        owner_id,
        effective_date,
        (
            Posting(card.id, card.currency, amount),
            Posting(cash.id, cash.currency, amount.copy_negate()),
        ),
    )
    await journals.append(entry)
    return entry


async def transfer_currency(
    journals: JournalRepository,
    *,
    entry_id: UUID,
    owner_id: UUID,
    effective_date: date,
    source_id: UUID,
    target_id: UUID,
    source_clearing_id: UUID,
    target_clearing_id: UUID,
    quote_id: UUID,
    amount: Decimal,
) -> JournalEntry:
    source = await _account(journals, owner_id, source_id)
    target = await _account(journals, owner_id, target_id)
    source_clearing = await _account(journals, owner_id, source_clearing_id)
    target_clearing = await _account(journals, owner_id, target_clearing_id)
    quote = await journals.get_fx_quote(quote_id=quote_id)
    if (
        quote is None
        or (quote.base_currency, quote.quote_currency) != (source.currency, target.currency)
        or quote.effective_at.astimezone(UTC).date() > effective_date
    ):
        raise InvalidJournal("A historical quote matching both currencies is required.")
    if (
        source.kind != "asset"
        or target.kind != "asset"
        or source_clearing.kind != "clearing"
        or target_clearing.kind != "clearing"
        or source.currency != source_clearing.currency
        or target.currency != target_clearing.currency
    ):
        raise InvalidJournal(
            "An FX transfer requires an asset and clearing account in each currency."
        )
    converted = convert_amount(amount, quote.rate)
    entry = JournalEntry(
        entry_id,
        owner_id,
        effective_date,
        (
            Posting(source.id, source.currency, amount.copy_negate()),
            Posting(source_clearing.id, source.currency, amount),
            Posting(target.id, target.currency, converted),
            Posting(target_clearing.id, target.currency, converted.copy_negate()),
        ),
        fx_rate_id=quote.id,
    )
    await journals.append(entry)
    return entry


async def reverse_journal(
    journals: JournalRepository,
    *,
    owner_id: UUID,
    original_id: UUID,
    reversal_id: UUID,
    effective_date: date,
    replacement: JournalEntry | None = None,
) -> JournalEntry:
    original = await journals.get(owner_id=owner_id, entry_id=original_id)
    if original is None:
        raise InvalidJournal("Journal is unavailable.")
    if original.reverses_entry_id is not None or effective_date < original.effective_date:
        raise InvalidJournal("A reversal requires an original journal and a valid effective date.")
    if reversal_id == original_id:
        raise InvalidJournal("A reversal must have its own journal ID.")

    if replacement is not None:
        if (
            replacement.owner_id != owner_id
            or replacement.id in (original_id, reversal_id)
            or replacement.reverses_entry_id is not None
            or replacement.replaces_entry_id is not None
        ):
            raise InvalidJournal("Replacement must be a new journal owned by the same user.")
        replacement = replace(replacement, replaces_entry_id=original_id)
        validate_journal(replacement)

    reversal = JournalEntry(
        reversal_id,
        owner_id,
        effective_date,
        tuple(
            replace(posting, amount=posting.amount.copy_negate()) for posting in original.postings
        ),
        reverses_entry_id=original_id,
        fx_rate_id=original.fx_rate_id,
    )
    await journals.append(reversal)
    if replacement is not None:
        await journals.append(replacement)
    return reversal
