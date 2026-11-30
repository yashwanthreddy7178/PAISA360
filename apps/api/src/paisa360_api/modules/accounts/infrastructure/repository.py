from typing import cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.modules.accounts.application.ports import AccountSort
from paisa360_api.modules.accounts.domain.entities import Account, Currency
from paisa360_api.persistence.models import Account as AccountRow


def _to_domain(row: AccountRow) -> Account:
    return Account(row.id, row.owner_id, row.name, cast(Currency, row.currency))


class SqlAccountRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def fetch_page(
        self,
        *,
        owner_id: UUID,
        currency: Currency | None,
        sort: AccountSort,
        after: UUID | None,
        limit: int,
    ) -> tuple[Account, ...]:
        query = select(AccountRow).where(AccountRow.owner_id == owner_id)
        if currency is not None:
            query = query.where(AccountRow.currency == currency)
        ascending = sort == "id"
        if after is not None:
            query = query.where(AccountRow.id > after if ascending else AccountRow.id < after)
        order = AccountRow.id.asc() if ascending else AccountRow.id.desc()
        rows = await self._session.scalars(query.order_by(order).limit(limit))
        return tuple(_to_domain(row) for row in rows)

    async def get(self, *, owner_id: UUID, account_id: UUID) -> Account | None:
        row = await self._session.scalar(
            select(AccountRow).where(AccountRow.owner_id == owner_id, AccountRow.id == account_id)
        )
        return _to_domain(row) if row is not None else None

    async def save(self, account: Account) -> None:
        statement = insert(AccountRow).values(
            id=account.id, owner_id=account.owner_id, currency=account.currency, name=account.name
        )
        written_id = await self._session.scalar(
            statement.on_conflict_do_update(
                index_elements=[AccountRow.id],
                set_={"name": statement.excluded.name, "currency": statement.excluded.currency},
                where=AccountRow.owner_id == account.owner_id,
            ).returning(AccountRow.id)
        )
        if written_id is None:
            raise ValueError("Account could not be saved.")
