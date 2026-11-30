from typing import Protocol
from uuid import UUID

from paisa360_api.modules.ledger.domain.entities import JournalEntry


class JournalRepository(Protocol):
    async def get(self, *, owner_id: UUID, entry_id: UUID) -> JournalEntry | None:
        """Return the entry for this owner, or None if it is absent or belongs to another owner."""
        ...

    async def append(self, entry: JournalEntry) -> None:
        """Stage a new entry and its postings in the caller's transaction."""
        ...
