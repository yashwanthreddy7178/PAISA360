import base64
import hmac
from dataclasses import dataclass
from uuid import UUID

from paisa360_api.modules.accounts.application.ports import AccountRepository, AccountSort
from paisa360_api.modules.accounts.domain.entities import Account, Currency

DEFAULT_PAGE_SIZE = 25
MAX_PAGE_SIZE = 100
CURSOR_LENGTH = 64


class InvalidAccountCursor(ValueError):
    """The supplied cursor is invalid for the current account query."""


@dataclass(frozen=True)
class AccountPage:
    items: tuple[Account, ...]
    next_cursor: str | None


async def list_accounts(
    repository: AccountRepository,
    *,
    owner_id: UUID,
    cursor_key: bytes,
    limit: int = DEFAULT_PAGE_SIZE,
    sort: AccountSort = "id",
    currency: Currency | None = None,
    cursor: str | None = None,
) -> AccountPage:
    if not 1 <= limit <= MAX_PAGE_SIZE:
        raise ValueError("Account page size is out of range.")
    if len(cursor_key) < 32:
        raise ValueError("Account cursor signing requires at least 32 bytes.")

    context = f"accounts:v1:{owner_id}:{sort}:{currency or ''}:".encode()
    after = None
    if cursor is not None:
        if len(cursor) != CURSOR_LENGTH:
            raise InvalidAccountCursor()
        try:
            data = base64.b64decode(cursor, altchars=b"-_", validate=True)
        except ValueError:
            raise InvalidAccountCursor() from None
        account_id = data[:16]
        signature = hmac.digest(cursor_key, context + account_id, "sha256")
        expected = base64.urlsafe_b64encode(account_id + signature).decode("ascii")
        if not hmac.compare_digest(expected, cursor):
            raise InvalidAccountCursor()
        after = UUID(bytes=account_id)

    rows = await repository.fetch_page(
        owner_id=owner_id, currency=currency, sort=sort, after=after, limit=limit + 1
    )
    items = tuple(rows[:limit])
    next_cursor = None
    if len(rows) > limit:
        account_id = items[-1].id.bytes
        signature = hmac.digest(cursor_key, context + account_id, "sha256")
        next_cursor = base64.urlsafe_b64encode(account_id + signature).decode("ascii")
    return AccountPage(items, next_cursor)
