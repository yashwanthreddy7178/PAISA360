from typing import Protocol
from uuid import UUID

from paisa360_api.modules.ledger.domain.entities import FxQuote, JournalEntry, LedgerAccount


class JournalRepository(Protocol):
    async def get_account(self, *, owner_id: UUID, account_id: UUID) -> LedgerAccount | None: ...

    async def get_fx_quote(self, *, quote_id: UUID) -> FxQuote | None: ...

    async def get(self, *, owner_id: UUID, entry_id: UUID) -> JournalEntry | None:
        """Return the entry for this owner, or None if it is absent or belongs to another owner."""
        ...

    async def append(self, entry: JournalEntry) -> None:
        """Stage a new entry and its postings in the caller's transaction."""
        ...
