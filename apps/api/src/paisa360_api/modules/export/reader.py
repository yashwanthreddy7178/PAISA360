"""Read explicitly selected financial fields from one owner-scoped snapshot."""

from uuid import UUID

from sqlalchemy import Table, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from paisa360_api.dependencies import ExportReader, FinancialRecord, FinancialRecordReader
from paisa360_api.persistence import models

EXPORT_FIELDS = {
    "accounts": "id name currency closed_on connection_id",
    "balance_snapshots": "id account_id currency balance source fx_rate_id effective_at observed_at",
    "provider_connections": "id institution_id provider provider_environment disconnected_at",
    "consents": "id connection_id effective_from effective_to scopes",
    "imports": "id account_id status created_at",
    "transactions": "id refund_of_id account_id destination_account_id observation_id import_id category_id effective_date currency amount kind",
    "provider_observations": "id account_id effective_date observed_at currency original_amount status canonical_id",
    "categories": "id name kind",
    "splits": "id transaction_id category_id currency amount",
    "ledger_accounts": "id account_id currency name kind",
    "journal_entries": "id transaction_id reverses_entry_id replaces_entry_id fx_rate_id effective_date recorded_at",
    "journal_postings": "id entry_id ledger_account_id currency amount",
    "debts": "id account_id name currency original_principal minimum_payment term_months originated_on closed_on",
    "rate_history": "id debt_id effective_from annual_rate",
    "debt_payments": "id debt_id entry_id effective_date currency amount",
    "budgets": "id category_id period_start currency planned_amount",
    "income": "id expected_on entry_id currency expected_amount",
    "goals": "id name target_on currency target_amount",
    "holdings": "id account_id instrument_key effective_at currency quantity unit_price",
}


def financial_record_reader(
    sessions: async_sessionmaker[AsyncSession],
) -> FinancialRecordReader:
    async def read(
        name: FinancialRecord, owner_id: UUID, record_id: UUID
    ) -> dict[str, object] | None:
        table = models.Base.metadata.tables[f"paisa360.{name}"]
        columns = [table.c[field] for field in EXPORT_FIELDS[name].split()]
        async with sessions() as session:
            result = await session.execute(
                select(*columns).where(table.c.owner_id == owner_id, table.c.id == record_id)
            )
            row = result.mappings().one_or_none()
            return dict(row) if row is not None else None

    return read


def export_reader(sessions: async_sessionmaker[AsyncSession]) -> ExportReader:
    async def read(owner_id: UUID) -> dict[str, list[dict[str, object]]]:
        async with sessions.begin() as session:
            await session.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"))
            records: dict[str, list[dict[str, object]]] = {}
            for name, fields in EXPORT_FIELDS.items():
                table = models.Base.metadata.tables[f"paisa360.{name}"]
                query = select(*(table.c[field] for field in fields.split()))
                rows = await session.execute(
                    query.where(table.c.owner_id == owner_id).order_by(table.c.id)
                )
                records[name] = [dict(row) for row in rows.mappings()]

            rates = models.Base.metadata.tables["paisa360.fx_rates"]
            sources: tuple[Table, ...] = (
                models.Base.metadata.tables["paisa360.balance_snapshots"],
                models.Base.metadata.tables["paisa360.journal_entries"],
            )
            references = [
                select(source.c.id)
                .where(source.c.owner_id == owner_id, source.c.fx_rate_id == rates.c.id)
                .exists()
                for source in sources
            ]
            rows = await session.execute(
                select(rates).where(references[0] | references[1]).order_by(rates.c.id)
            )
            records["fx_rates"] = [dict(row) for row in rows.mappings()]
            return records

    return read
