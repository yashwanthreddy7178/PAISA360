"""Typed ORM mappings for the migration-owned PostgreSQL schema."""

from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import Boolean, Date, DateTime, Integer, MetaData, Numeric, Text, Uuid, text
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    metadata = MetaData(schema="paisa360")


class OwnedRecord:
    id: Mapped[UUID] = mapped_column(
        Uuid, primary_key=True, server_default=text("gen_random_uuid()")
    )
    owner_id: Mapped[UUID] = mapped_column(Uuid)


class User(Base):
    __tablename__ = "users"
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )


class Preference(OwnedRecord, Base):
    __tablename__ = "preferences"
    reporting_currency: Mapped[str] = mapped_column(Text)
    time_zone: Mapped[str] = mapped_column(Text)


class Institution(Base):
    __tablename__ = "institutions"
    id: Mapped[UUID] = mapped_column(
        Uuid, primary_key=True, server_default=text("gen_random_uuid()")
    )
    provider: Mapped[str] = mapped_column(Text)
    external_id: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)


class ProviderConnection(OwnedRecord, Base):
    __tablename__ = "provider_connections"
    institution_id: Mapped[UUID] = mapped_column(Uuid)
    provider: Mapped[str] = mapped_column(Text)
    provider_environment: Mapped[str] = mapped_column(Text)
    external_id: Mapped[str] = mapped_column(Text)
    credential_ref: Mapped[str | None] = mapped_column(Text)
    plaid_token_ciphertext: Mapped[str | None] = mapped_column(Text)
    plaid_public_token_digest: Mapped[str | None] = mapped_column(Text)
    plaid_sync_cursor: Mapped[str | None] = mapped_column(Text)
    plaid_repair_required: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    plaid_consent_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    plaid_repair_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    disconnected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Consent(OwnedRecord, Base):
    __tablename__ = "consents"
    connection_id: Mapped[UUID] = mapped_column(Uuid)
    effective_from: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    effective_to: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    scopes: Mapped[list[str]] = mapped_column(ARRAY(Text()))


class Account(OwnedRecord, Base):
    __tablename__ = "accounts"
    connection_id: Mapped[UUID | None] = mapped_column(Uuid)
    external_id: Mapped[str | None] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    currency: Mapped[str] = mapped_column(Text)
    closed_on: Mapped[date | None] = mapped_column(Date)
    opening_balance: Mapped[Decimal | None] = mapped_column(Numeric(24, 8))
    opened_on: Mapped[date | None] = mapped_column(Date)
    linked_kind: Mapped[str | None] = mapped_column(Text)


class BalanceSnapshot(OwnedRecord, Base):
    __tablename__ = "balance_snapshots"
    account_id: Mapped[UUID] = mapped_column(Uuid)
    currency: Mapped[str] = mapped_column(Text)
    balance: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    source: Mapped[str] = mapped_column(Text)
    fx_rate_id: Mapped[UUID | None] = mapped_column(Uuid)
    effective_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    observed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )


class ProviderObservation(OwnedRecord, Base):
    __tablename__ = "provider_observations"
    account_id: Mapped[UUID] = mapped_column(Uuid)
    external_id: Mapped[str] = mapped_column(Text)
    effective_date: Mapped[date] = mapped_column(Date)
    observed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
    currency: Mapped[str] = mapped_column(Text)
    original_amount: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    status: Mapped[str] = mapped_column(Text)
    intent: Mapped[str | None] = mapped_column(Text)
    related_account_id: Mapped[UUID | None] = mapped_column(Uuid)
    related_external_id: Mapped[str | None] = mapped_column(Text)
    pending_external_id: Mapped[str | None] = mapped_column(Text)
    previous_pending_amount: Mapped[Decimal | None] = mapped_column(Numeric(24, 8))
    previous_pending_date: Mapped[date | None] = mapped_column(Date)
    canonical_id: Mapped[UUID | None] = mapped_column(Uuid)
    review_reason: Mapped[str | None] = mapped_column(Text)


class Category(OwnedRecord, Base):
    __tablename__ = "categories"
    name: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(Text)


class Rule(OwnedRecord, Base):
    __tablename__ = "rules"
    category_id: Mapped[UUID] = mapped_column(Uuid)
    priority: Mapped[int] = mapped_column(Integer)
    criteria: Mapped[dict[str, Any]] = mapped_column(JSONB)
    effective_from: Mapped[date] = mapped_column(Date)
    effective_to: Mapped[date | None] = mapped_column(Date)


class StatementImport(OwnedRecord, Base):
    __tablename__ = "imports"
    account_id: Mapped[UUID] = mapped_column(Uuid)
    content_fingerprint: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )


class Transaction(OwnedRecord, Base):
    __tablename__ = "transactions"
    refund_of_id: Mapped[UUID | None] = mapped_column(Uuid)
    account_id: Mapped[UUID] = mapped_column(Uuid)
    destination_account_id: Mapped[UUID | None] = mapped_column(Uuid)
    observation_id: Mapped[UUID | None] = mapped_column(Uuid)
    import_id: Mapped[UUID | None] = mapped_column(Uuid)
    category_id: Mapped[UUID | None] = mapped_column(Uuid)
    effective_date: Mapped[date] = mapped_column(Date)
    currency: Mapped[str] = mapped_column(Text)
    amount: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    kind: Mapped[str] = mapped_column(Text)
    merchant: Mapped[str | None] = mapped_column(Text)
    category_overridden: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))


class Split(OwnedRecord, Base):
    __tablename__ = "splits"
    transaction_id: Mapped[UUID] = mapped_column(Uuid)
    category_id: Mapped[UUID] = mapped_column(Uuid)
    currency: Mapped[str] = mapped_column(Text)
    amount: Mapped[Decimal] = mapped_column(Numeric(24, 8))


class LedgerAccount(OwnedRecord, Base):
    __tablename__ = "ledger_accounts"
    account_id: Mapped[UUID | None] = mapped_column(Uuid)
    currency: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(Text)


class FxRate(Base):
    __tablename__ = "fx_rates"
    id: Mapped[UUID] = mapped_column(
        Uuid, primary_key=True, server_default=text("gen_random_uuid()")
    )
    base_currency: Mapped[str] = mapped_column(Text)
    quote_currency: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(Text)
    effective_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    recorded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
    rate: Mapped[Decimal] = mapped_column(Numeric(28, 12))


class JournalEntry(OwnedRecord, Base):
    __tablename__ = "journal_entries"
    transaction_id: Mapped[UUID | None] = mapped_column(Uuid)
    reverses_entry_id: Mapped[UUID | None] = mapped_column(Uuid)
    replaces_entry_id: Mapped[UUID | None] = mapped_column(Uuid)
    fx_rate_id: Mapped[UUID | None] = mapped_column(Uuid)
    effective_date: Mapped[date] = mapped_column(Date)
    recorded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )


class JournalPosting(OwnedRecord, Base):
    __tablename__ = "journal_postings"
    entry_id: Mapped[UUID] = mapped_column(Uuid)
    ledger_account_id: Mapped[UUID] = mapped_column(Uuid)
    currency: Mapped[str] = mapped_column(Text)
    amount: Mapped[Decimal] = mapped_column(Numeric(24, 8))


class Debt(OwnedRecord, Base):
    __tablename__ = "debts"
    account_id: Mapped[UUID | None] = mapped_column(Uuid)
    name: Mapped[str] = mapped_column(Text)
    currency: Mapped[str] = mapped_column(Text)
    original_principal: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    minimum_payment: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    term_months: Mapped[int] = mapped_column(Integer)
    originated_on: Mapped[date] = mapped_column(Date)
    closed_on: Mapped[date | None] = mapped_column(Date)


class DebtRate(OwnedRecord, Base):
    __tablename__ = "rate_history"
    debt_id: Mapped[UUID] = mapped_column(Uuid)
    effective_from: Mapped[date] = mapped_column(Date)
    annual_rate: Mapped[Decimal] = mapped_column(Numeric(12, 8))


class DebtPayment(OwnedRecord, Base):
    __tablename__ = "debt_payments"
    debt_id: Mapped[UUID] = mapped_column(Uuid)
    entry_id: Mapped[UUID] = mapped_column(Uuid)
    effective_date: Mapped[date] = mapped_column(Date)
    currency: Mapped[str] = mapped_column(Text)
    amount: Mapped[Decimal] = mapped_column(Numeric(24, 8))


class AmortizationSchedule(OwnedRecord, Base):
    __tablename__ = "amortization_schedules"
    debt_id: Mapped[UUID] = mapped_column(Uuid)
    as_of: Mapped[date] = mapped_column(Date)
    strategy: Mapped[str] = mapped_column(Text)
    inputs: Mapped[dict[str, Any]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )


class Budget(OwnedRecord, Base):
    __tablename__ = "budgets"
    category_id: Mapped[UUID] = mapped_column(Uuid)
    period_start: Mapped[date] = mapped_column(Date)
    currency: Mapped[str] = mapped_column(Text)
    planned_amount: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    rollover: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))


class Income(OwnedRecord, Base):
    __tablename__ = "income"
    expected_on: Mapped[date] = mapped_column(Date)
    entry_id: Mapped[UUID | None] = mapped_column(Uuid)
    currency: Mapped[str] = mapped_column(Text)
    expected_amount: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    account_id: Mapped[UUID | None] = mapped_column(Uuid)
    period_start: Mapped[date | None] = mapped_column(Date)
    period_end: Mapped[date | None] = mapped_column(Date)
    gross: Mapped[Decimal | None] = mapped_column(Numeric(24, 8))
    deductions: Mapped[list[dict[str, str]] | None] = mapped_column(JSONB)
    received_on: Mapped[date | None] = mapped_column(Date)


class RecurringExpense(OwnedRecord, Base):
    __tablename__ = "recurring_expenses"
    account_id: Mapped[UUID] = mapped_column(Uuid)
    merchant_key: Mapped[str] = mapped_column(Text)
    merchant: Mapped[str] = mapped_column(Text)
    currency: Mapped[str] = mapped_column(Text)
    amount: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    next_on: Mapped[date] = mapped_column(Date)
    dismissed: Mapped[bool] = mapped_column(Boolean)


class BillSchedule(OwnedRecord, Base):
    __tablename__ = "bill_schedules"
    name: Mapped[str] = mapped_column(Text)
    amount: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    currency: Mapped[str] = mapped_column(Text)
    first_due_on: Mapped[date] = mapped_column(Date)
    recurrence: Mapped[str] = mapped_column(Text)
    time_zone: Mapped[str] = mapped_column(Text)
    reminder_days: Mapped[int] = mapped_column(Integer)
    reminders_enabled: Mapped[bool] = mapped_column(Boolean)


class BillSettlement(OwnedRecord, Base):
    __tablename__ = "bill_settlements"
    bill_id: Mapped[UUID] = mapped_column(Uuid)
    due_on: Mapped[date] = mapped_column(Date)


class Goal(OwnedRecord, Base):
    __tablename__ = "goals"
    name: Mapped[str] = mapped_column(Text)
    target_on: Mapped[date | None] = mapped_column(Date)
    currency: Mapped[str] = mapped_column(Text)
    target_amount: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    kind: Mapped[str] = mapped_column(Text, server_default=text("'custom'"))
    monthly_assumption: Mapped[Decimal | None] = mapped_column(Numeric(24, 8))


class GoalContribution(OwnedRecord, Base):
    __tablename__ = "goal_contributions"
    goal_id: Mapped[UUID] = mapped_column(Uuid)
    occurred_on: Mapped[date] = mapped_column(Date)
    amount: Mapped[Decimal] = mapped_column(Numeric(24, 8))


class Holding(OwnedRecord, Base):
    __tablename__ = "holdings"
    account_id: Mapped[UUID | None] = mapped_column(Uuid)
    instrument_key: Mapped[str] = mapped_column(Text)
    effective_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    currency: Mapped[str] = mapped_column(Text)
    quantity: Mapped[Decimal] = mapped_column(Numeric(28, 12))
    unit_price: Mapped[Decimal | None] = mapped_column(Numeric(28, 12))
    acquisition_cost: Mapped[Decimal | None] = mapped_column(Numeric(28, 12))
    asset_class: Mapped[str | None] = mapped_column(Text)
    country: Mapped[str | None] = mapped_column(Text)
    price_as_of: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class InvestmentActivity(OwnedRecord, Base):
    __tablename__ = "investment_activity"
    kind: Mapped[str] = mapped_column(Text)
    occurred_on: Mapped[date] = mapped_column(Date)
    currency: Mapped[str] = mapped_column(Text)
    amount: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    disposed_cost: Mapped[Decimal | None] = mapped_column(Numeric(24, 8))


class WebhookEvent(OwnedRecord, Base):
    __tablename__ = "webhook_events"
    connection_id: Mapped[UUID] = mapped_column(Uuid)
    delivery_key: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(Text)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )


class OutboxMessage(OwnedRecord, Base):
    __tablename__ = "outbox"
    kind: Mapped[str] = mapped_column(Text)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB)
    idempotency_key: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
    available_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class SyncJob(OwnedRecord, Base):
    __tablename__ = "sync_jobs"
    connection_id: Mapped[UUID] = mapped_column(Uuid)
    request_key: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )


class AuditLog(OwnedRecord, Base):
    __tablename__ = "audit_logs"
    actor_id: Mapped[UUID | None] = mapped_column(Uuid)
    action: Mapped[str] = mapped_column(Text)
    entity_type: Mapped[str] = mapped_column(Text)
    entity_id: Mapped[UUID] = mapped_column(Uuid)
    recorded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
