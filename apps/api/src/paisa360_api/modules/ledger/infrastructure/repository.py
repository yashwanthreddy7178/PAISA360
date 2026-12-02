from collections import Counter
from typing import cast
from uuid import UUID

from sqlalchemy import insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.modules.ledger.domain.entities import (
    Currency,
    FxQuote,
    JournalEntry,
    LedgerAccount,
    Posting,
)
from paisa360_api.modules.ledger.domain.rules import InvalidJournal, validate_journal
from paisa360_api.persistence.models import AuditLog, FxRate
from paisa360_api.persistence.models import JournalEntry as JournalEntryRow
from paisa360_api.persistence.models import JournalPosting as PostingRow
from paisa360_api.persistence.models import LedgerAccount as LedgerAccountRow


class SqlJournalRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get_account(self, *, owner_id: UUID, account_id: UUID) -> LedgerAccount | None:
        row = await self._session.scalar(
            select(LedgerAccountRow).where(
                LedgerAccountRow.owner_id == owner_id, LedgerAccountRow.id == account_id
            )
        )
        if row is None:
            return None
        return LedgerAccount(row.id, cast(Currency, row.currency), row.kind)

    async def get_fx_quote(self, *, quote_id: UUID) -> FxQuote | None:
        row = await self._session.get(FxRate, quote_id)
        if row is None:
            return None
        return FxQuote(
            row.id,
            cast(Currency, row.base_currency),
            cast(Currency, row.quote_currency),
            row.effective_at,
            row.rate,
        )

    async def get(self, *, owner_id: UUID, entry_id: UUID) -> JournalEntry | None:
        result = await self._session.execute(
            select(JournalEntryRow, PostingRow)
            .outerjoin(
                PostingRow,
                (PostingRow.owner_id == JournalEntryRow.owner_id)
                & (PostingRow.entry_id == JournalEntryRow.id),
            )
            .where(JournalEntryRow.owner_id == owner_id, JournalEntryRow.id == entry_id)
            .order_by(PostingRow.ledger_account_id, PostingRow.amount, PostingRow.id)
        )
        rows = result.all()
        if not rows:
            return None
        entry = rows[0][0]
        postings = tuple(
            Posting(
                posting.ledger_account_id,
                cast(Currency, posting.currency),
                posting.amount,
            )
            for _, posting in rows
            if posting is not None
        )
        return JournalEntry(
            entry.id,
            entry.owner_id,
            entry.effective_date,
            postings,
            reverses_entry_id=entry.reverses_entry_id,
            replaces_entry_id=entry.replaces_entry_id,
            fx_rate_id=entry.fx_rate_id,
            transaction_id=entry.transaction_id,
        )

    async def append(self, entry: JournalEntry) -> None:
        validate_journal(entry)
        if entry.reverses_entry_id is not None:
            original = await self.get(owner_id=entry.owner_id, entry_id=entry.reverses_entry_id)
            if (
                original is None
                or original.reverses_entry_id is not None
                or original.fx_rate_id != entry.fx_rate_id
                or original.effective_date > entry.effective_date
                or Counter(
                    (p.account_id, p.currency, p.amount.copy_negate()) for p in original.postings
                )
                != Counter((p.account_id, p.currency, p.amount) for p in entry.postings)
            ):
                raise InvalidJournal("A reversal must offset the original journal exactly.")
        if entry.replaces_entry_id is not None:
            reversal_id = await self._session.scalar(
                select(JournalEntryRow.id).where(
                    JournalEntryRow.owner_id == entry.owner_id,
                    JournalEntryRow.reverses_entry_id == entry.replaces_entry_id,
                )
            )
            if reversal_id is None:
                raise InvalidJournal("A replacement requires a reversal of the original journal.")

        self._session.add(
            JournalEntryRow(
                id=entry.id,
                owner_id=entry.owner_id,
                effective_date=entry.effective_date,
                reverses_entry_id=entry.reverses_entry_id,
                replaces_entry_id=entry.replaces_entry_id,
                fx_rate_id=entry.fx_rate_id,
                transaction_id=entry.transaction_id,
            )
        )
        await self._session.flush()
        await self._session.execute(
            insert(PostingRow),
            [
                {
                    "owner_id": entry.owner_id,
                    "entry_id": entry.id,
                    "ledger_account_id": posting.account_id,
                    "currency": posting.currency,
                    "amount": posting.amount,
                }
                for posting in entry.postings
            ],
        )
        if entry.reverses_entry_id is not None or entry.replaces_entry_id is not None:
            self._session.add(
                AuditLog(
                    owner_id=entry.owner_id,
                    actor_id=entry.owner_id,
                    entity_type="journal_entry",
                    entity_id=entry.id,
                    action="reversal" if entry.reverses_entry_id is not None else "replacement",
                )
            )
