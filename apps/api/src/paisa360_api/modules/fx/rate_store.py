from datetime import datetime
from typing import cast

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.modules.accounts.domain.money import Currency
from paisa360_api.modules.fx.rates import Rate
from paisa360_api.persistence.models import FxRate


class SqlRateStore:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def save(self, rate: Rate) -> None:
        values = {
            "base_currency": rate.base_currency,
            "quote_currency": rate.quote_currency,
            "source": rate.source,
            "effective_at": rate.effective_at,
        }
        await self.session.execute(
            insert(FxRate)
            .values(**values, rate=rate.rate)
            .on_conflict_do_nothing(index_elements=list(values))
        )
        saved = await self.session.scalar(select(FxRate.rate).filter_by(**values))
        if saved != rate.rate:
            raise ValueError("An FX snapshot with this identity already has a different rate.")

    async def latest_row(self, base: str, quote: Currency, as_of: datetime) -> FxRate | None:
        row: FxRate | None = await self.session.scalar(
            select(FxRate)
            .where(
                FxRate.base_currency == base,
                FxRate.quote_currency == quote,
                FxRate.effective_at <= as_of,
            )
            .order_by(FxRate.effective_at.desc(), FxRate.recorded_at.desc(), FxRate.id)
            .limit(1)
        )
        return row

    async def latest(self, base: Currency, quote: Currency, as_of: datetime) -> Rate | None:
        row = await self.latest_row(base, quote, as_of)
        if row is None:
            return None
        return Rate(
            cast(Currency, row.base_currency),
            cast(Currency, row.quote_currency),
            row.rate,
            row.source,
            row.effective_at,
        )
