from typing import Protocol
from uuid import UUID

from paisa360_api.modules.accounts.domain.entities import Account


class AccountRepository(Protocol):
    async def get(self, *, owner_id: UUID, account_id: UUID) -> Account | None:
        """Return the account for this owner, or None if it is absent or belongs to another owner."""
        ...

    async def save(self, account: Account) -> None:
        """Persist an account scoped to its owner without changing an existing account's owner."""
        ...
