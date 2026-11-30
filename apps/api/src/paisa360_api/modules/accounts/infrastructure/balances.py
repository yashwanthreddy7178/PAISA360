from datetime import datetime
from typing import cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.modules.accounts.domain.balances import (
    BalanceQuote,
    BalanceReport,
    BalanceSnapshot,
)
from paisa360_api.modules.accounts.domain.entities import Currency
from paisa360_api.persistence.models import BalanceSnapshot as SnapshotRow
from paisa360_api.persistence.models import FxRate


def _to_domain(row: SnapshotRow, rate: FxRate | None) -> BalanceSnapshot:
    quote = (
        BalanceQuote(
            rate.id,
            cast(Currency, rate.base_currency),
            cast(Currency, rate.quote_currency),
            rate.rate,
            rate.source,
            rate.effective_at,
        )
        if rate is not None
        else None
    )
    return BalanceSnapshot(
        row.id,
        BalanceReport(
            row.owner_id,
            row.account_id,
            cast(Currency, row.currency),
            row.balance,
            row.effective_at,
            row.observed_at,
            row.source,
            row.fx_rate_id,
        ),
        quote,
    )


class SqlBalanceRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def append(self, report: BalanceReport) -> BalanceSnapshot:
        rate = None
        if report.fx_rate_id is not None:
            rate = await self._session.get(FxRate, report.fx_rate_id)
            if (
                rate is None
                or rate.base_currency != report.currency
                or rate.effective_at > report.effective_at
            ):
                raise ValueError("FX quote is unavailable for this balance report.")

        statement = (
            insert(SnapshotRow)
            .values(
                owner_id=report.owner_id,
                account_id=report.account_id,
                currency=report.currency,
                balance=report.amount,
                effective_at=report.effective_at,
                observed_at=report.observed_at,
                source=report.source,
                fx_rate_id=report.fx_rate_id,
            )
            .on_conflict_do_nothing(constraint="balance_snapshots_report_key")
            .returning(SnapshotRow)
        )
        saved = (await self._session.scalars(statement)).one_or_none()
        if saved is None:
            saved = (
                await self._session.scalars(
                    select(SnapshotRow).where(
                        SnapshotRow.owner_id == report.owner_id,
                        SnapshotRow.account_id == report.account_id,
                        SnapshotRow.currency == report.currency,
                        SnapshotRow.effective_at == report.effective_at,
                        SnapshotRow.observed_at == report.observed_at,
                        SnapshotRow.source == report.source,
                    )
                )
            ).one()
            if saved.balance != report.amount or saved.fx_rate_id != report.fx_rate_id:
                raise ValueError("A different balance was already recorded for this report.")
        return _to_domain(saved, rate)

    async def latest(
        self, *, owner_id: UUID, account_id: UUID, as_of: datetime
    ) -> BalanceSnapshot | None:
        recent = await self._session.execute(
            select(SnapshotRow, FxRate)
            .outerjoin(FxRate, SnapshotRow.fx_rate_id == FxRate.id)
            .where(
                SnapshotRow.owner_id == owner_id,
                SnapshotRow.account_id == account_id,
                SnapshotRow.effective_at <= as_of,
                SnapshotRow.observed_at <= as_of,
            )
            .order_by(
                SnapshotRow.effective_at.desc(),
                SnapshotRow.observed_at.desc(),
                SnapshotRow.id.desc(),
            )
            .limit(1)
        )
        row = recent.one_or_none()
        return _to_domain(row[0], row[1]) if row is not None else None

    async def history(
        self, *, owner_id: UUID, account_id: UUID, limit: int
    ) -> tuple[BalanceSnapshot, ...]:
        if limit < 1:
            raise ValueError("History limit must be positive.")
        rows = await self._session.execute(
            select(SnapshotRow, FxRate)
            .outerjoin(FxRate, SnapshotRow.fx_rate_id == FxRate.id)
            .where(SnapshotRow.owner_id == owner_id, SnapshotRow.account_id == account_id)
            .order_by(
                SnapshotRow.effective_at.desc(),
                SnapshotRow.observed_at.desc(),
                SnapshotRow.id.desc(),
            )
            .limit(limit)
        )
        return tuple(_to_domain(snapshot, rate) for snapshot, rate in rows)
