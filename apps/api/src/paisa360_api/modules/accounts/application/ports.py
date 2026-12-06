from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Literal, Protocol
from uuid import UUID

from paisa360_api.modules.accounts.domain.balances import BalanceReport, BalanceSnapshot
from paisa360_api.modules.accounts.domain.entities import Account, Currency

type AccountSort = Literal["id", "-id"]


class AccountRepository(Protocol):
    async def fetch_page(
        self,
        *,
        owner_id: UUID,
        currency: Currency | None,
        sort: AccountSort,
        after: UUID | None,
        limit: int,
    ) -> Sequence[Account]:
        """Filter by owner and currency before applying the exclusive ID boundary and limit."""
        ...

    async def get(self, *, owner_id: UUID, account_id: UUID) -> Account | None:
        """Return the account for this owner, or None if it is absent or belongs to another owner."""
        ...

    async def save(self, account: Account) -> None:
        """Persist an account scoped to its owner without changing an existing account's owner."""
        ...


class BalanceRepository(Protocol):
    async def append(self, report: BalanceReport) -> BalanceSnapshot: ...

    async def latest(
        self, *, owner_id: UUID, account_id: UUID, as_of: datetime
    ) -> BalanceSnapshot | None: ...

    async def history(
        self, *, owner_id: UUID, account_id: UUID, limit: int
    ) -> tuple[BalanceSnapshot, ...]: ...


@dataclass(frozen=True)
class ProviderAccount:
    external_id: str
    name: str
    currency: str | None


class BankProvider(Protocol):
    async def list_accounts(self, access_token: str) -> Sequence[ProviderAccount]:
        """Read account summaries using a server-side connection token."""
        ...
