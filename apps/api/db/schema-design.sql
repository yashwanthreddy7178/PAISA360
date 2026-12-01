-- Reviewed PFA1-40 baseline consumed by Alembic revision 0001_core_schema.
-- Subsequent schema changes belong in new revisions.
CREATE SCHEMA paisa360;
REVOKE ALL ON SCHEMA paisa360 FROM PUBLIC, anon, authenticated, service_role;

CREATE DOMAIN paisa360.currency_code AS text CHECK (VALUE IN ('USD', 'INR'));
CREATE DOMAIN paisa360.money_amount AS numeric(24, 8) CHECK (VALUE <> 'NaN');
CREATE DOMAIN paisa360.fx_rate AS numeric(28, 12) CHECK (VALUE > 0 AND VALUE <> 'NaN');

CREATE TABLE paisa360.users (
    id uuid PRIMARY KEY REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE paisa360.users ENABLE ROW LEVEL SECURITY;

CREATE TABLE paisa360.preferences (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    reporting_currency paisa360.currency_code NOT NULL,
    time_zone text NOT NULL,
    UNIQUE (owner_id, id),
    UNIQUE (owner_id)
);
ALTER TABLE paisa360.preferences ENABLE ROW LEVEL SECURITY;

CREATE TABLE paisa360.institutions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    provider text NOT NULL,
    external_id text NOT NULL,
    name text NOT NULL,
    UNIQUE (provider, external_id),
    UNIQUE (id, provider)
);
ALTER TABLE paisa360.institutions ENABLE ROW LEVEL SECURITY;

CREATE TABLE paisa360.provider_connections (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    institution_id uuid NOT NULL,
    provider text NOT NULL,
    provider_environment text NOT NULL,
    external_id text NOT NULL,
    credential_ref text,
    disconnected_at timestamptz,
    UNIQUE (owner_id, id),
    CONSTRAINT provider_connections_source_key UNIQUE (provider, provider_environment, external_id),
    FOREIGN KEY (institution_id, provider) REFERENCES paisa360.institutions(id, provider)
);
ALTER TABLE paisa360.provider_connections ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.provider_connections (institution_id, provider);

CREATE TABLE paisa360.consents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    connection_id uuid NOT NULL,
    effective_from timestamptz NOT NULL,
    effective_to timestamptz,
    scopes text[] NOT NULL,
    UNIQUE (owner_id, id),
    CHECK (effective_to IS NULL OR effective_to > effective_from),
    FOREIGN KEY (owner_id, connection_id)
        REFERENCES paisa360.provider_connections (owner_id, id)
);
ALTER TABLE paisa360.consents ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.consents (owner_id, connection_id, effective_from);

CREATE TABLE paisa360.accounts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    connection_id uuid,
    external_id text,
    name text NOT NULL,
    currency paisa360.currency_code NOT NULL,
    closed_on date,
    UNIQUE (owner_id, id),
    CHECK ((connection_id IS NULL) = (external_id IS NULL)),
    UNIQUE (owner_id, connection_id, external_id),
    UNIQUE (owner_id, id, currency),
    FOREIGN KEY (owner_id, connection_id)
        REFERENCES paisa360.provider_connections (owner_id, id)
);
ALTER TABLE paisa360.accounts ENABLE ROW LEVEL SECURITY;

CREATE TABLE paisa360.balance_snapshots (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    account_id uuid NOT NULL,
    currency paisa360.currency_code NOT NULL,
    balance paisa360.money_amount NOT NULL,
    effective_at timestamptz NOT NULL,
    observed_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_id, id),
    UNIQUE (owner_id, account_id, currency, effective_at),
    FOREIGN KEY (owner_id, account_id, currency)
        REFERENCES paisa360.accounts (owner_id, id, currency)
);
ALTER TABLE paisa360.balance_snapshots ENABLE ROW LEVEL SECURITY;

CREATE TABLE paisa360.provider_observations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    account_id uuid NOT NULL,
    external_id text NOT NULL,
    effective_date date NOT NULL,
    observed_at timestamptz NOT NULL DEFAULT now(),
    currency paisa360.currency_code NOT NULL,
    original_amount paisa360.money_amount NOT NULL,
    status text NOT NULL CHECK (status IN ('pending', 'posted', 'removed')),
    UNIQUE (owner_id, id),
    CONSTRAINT provider_observations_source_key UNIQUE (owner_id, account_id, external_id),
    UNIQUE (owner_id, id, account_id, currency),
    FOREIGN KEY (owner_id, account_id, currency)
        REFERENCES paisa360.accounts (owner_id, id, currency)
);
ALTER TABLE paisa360.provider_observations ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.provider_observations (owner_id, account_id, currency);

CREATE TABLE paisa360.categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    name text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('income', 'expense')),
    UNIQUE (owner_id, id),
    UNIQUE (owner_id, kind, name)
);
ALTER TABLE paisa360.categories ENABLE ROW LEVEL SECURITY;

CREATE TABLE paisa360.rules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    category_id uuid NOT NULL,
    priority integer NOT NULL,
    criteria jsonb NOT NULL,
    effective_from date NOT NULL,
    effective_to date,
    UNIQUE (owner_id, id),
    CHECK (effective_to IS NULL OR effective_to > effective_from),
    FOREIGN KEY (owner_id, category_id)
        REFERENCES paisa360.categories (owner_id, id)
);
ALTER TABLE paisa360.rules ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.rules (owner_id, category_id);

CREATE TABLE paisa360.imports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    account_id uuid NOT NULL,
    content_fingerprint text NOT NULL,
    status text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_id, id),
    UNIQUE (owner_id, account_id, content_fingerprint),
    UNIQUE (owner_id, id, account_id),
    FOREIGN KEY (owner_id, account_id)
        REFERENCES paisa360.accounts (owner_id, id)
);
ALTER TABLE paisa360.imports ENABLE ROW LEVEL SECURITY;

CREATE TABLE paisa360.transactions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    account_id uuid NOT NULL,
    destination_account_id uuid,
    observation_id uuid,
    import_id uuid,
    category_id uuid,
    effective_date date NOT NULL,
    currency paisa360.currency_code NOT NULL,
    amount paisa360.money_amount NOT NULL,
    kind text NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
    UNIQUE (owner_id, id),
    UNIQUE (owner_id, observation_id),
    UNIQUE (owner_id, id, currency),
    CHECK ((kind = 'transfer') = (destination_account_id IS NOT NULL)),
    CHECK (destination_account_id IS DISTINCT FROM account_id),
    CHECK (num_nonnulls(observation_id, import_id) <= 1),
    FOREIGN KEY (owner_id, account_id, currency)
        REFERENCES paisa360.accounts (owner_id, id, currency),
    FOREIGN KEY (owner_id, destination_account_id)
        REFERENCES paisa360.accounts (owner_id, id),
    FOREIGN KEY (owner_id, observation_id, account_id, currency)
        REFERENCES paisa360.provider_observations (owner_id, id, account_id, currency),
    FOREIGN KEY (owner_id, import_id, account_id)
        REFERENCES paisa360.imports (owner_id, id, account_id),
    FOREIGN KEY (owner_id, category_id)
        REFERENCES paisa360.categories (owner_id, id)
);
ALTER TABLE paisa360.transactions ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.transactions (owner_id, account_id, currency, effective_date DESC, id);
CREATE INDEX ON paisa360.transactions (owner_id, effective_date DESC, id);
CREATE INDEX ON paisa360.transactions (owner_id, destination_account_id);
CREATE INDEX ON paisa360.transactions (owner_id, import_id, account_id);
CREATE INDEX ON paisa360.transactions (owner_id, category_id);

CREATE TABLE paisa360.splits (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    transaction_id uuid NOT NULL,
    category_id uuid NOT NULL,
    currency paisa360.currency_code NOT NULL,
    amount paisa360.money_amount NOT NULL,
    UNIQUE (owner_id, id),
    FOREIGN KEY (owner_id, transaction_id, currency)
        REFERENCES paisa360.transactions (owner_id, id, currency),
    FOREIGN KEY (owner_id, category_id)
        REFERENCES paisa360.categories (owner_id, id)
);
ALTER TABLE paisa360.splits ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.splits (owner_id, transaction_id, currency);
CREATE INDEX ON paisa360.splits (owner_id, category_id);

CREATE TABLE paisa360.ledger_accounts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    account_id uuid,
    currency paisa360.currency_code NOT NULL,
    name text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('asset', 'liability', 'equity', 'income', 'expense', 'clearing')),
    UNIQUE (owner_id, id),
    UNIQUE (owner_id, id, currency),
    UNIQUE (owner_id, account_id, currency),
    FOREIGN KEY (owner_id, account_id, currency)
        REFERENCES paisa360.accounts (owner_id, id, currency)
);
ALTER TABLE paisa360.ledger_accounts ENABLE ROW LEVEL SECURITY;

CREATE TABLE paisa360.fx_rates (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    base_currency paisa360.currency_code NOT NULL,
    quote_currency paisa360.currency_code NOT NULL,
    source text NOT NULL,
    effective_at timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    rate paisa360.fx_rate NOT NULL,
    CHECK (base_currency <> quote_currency),
    UNIQUE (base_currency, quote_currency, source, effective_at)
);
ALTER TABLE paisa360.fx_rates ENABLE ROW LEVEL SECURITY;

CREATE TABLE paisa360.journal_entries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    transaction_id uuid,
    reverses_entry_id uuid,
    replaces_entry_id uuid,
    fx_rate_id uuid REFERENCES paisa360.fx_rates(id),
    effective_date date NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_id, id),
    UNIQUE (owner_id, reverses_entry_id),
    UNIQUE (owner_id, replaces_entry_id),
    CHECK (num_nonnulls(reverses_entry_id, replaces_entry_id) <= 1),
    CHECK (id IS DISTINCT FROM reverses_entry_id AND id IS DISTINCT FROM replaces_entry_id),
    FOREIGN KEY (owner_id, transaction_id)
        REFERENCES paisa360.transactions (owner_id, id),
    FOREIGN KEY (owner_id, reverses_entry_id)
        REFERENCES paisa360.journal_entries (owner_id, id),
    FOREIGN KEY (owner_id, replaces_entry_id)
        REFERENCES paisa360.journal_entries (owner_id, id)
);
ALTER TABLE paisa360.journal_entries ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.journal_entries (owner_id, transaction_id);
CREATE INDEX ON paisa360.journal_entries (owner_id, effective_date DESC, id);
CREATE INDEX ON paisa360.journal_entries (fx_rate_id);

CREATE TABLE paisa360.journal_postings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    entry_id uuid NOT NULL,
    ledger_account_id uuid NOT NULL,
    currency paisa360.currency_code NOT NULL,
    amount paisa360.money_amount NOT NULL CHECK (amount <> 0),
    UNIQUE (owner_id, id),
    FOREIGN KEY (owner_id, entry_id)
        REFERENCES paisa360.journal_entries (owner_id, id),
    FOREIGN KEY (owner_id, ledger_account_id, currency)
        REFERENCES paisa360.ledger_accounts (owner_id, id, currency)
);
ALTER TABLE paisa360.journal_postings ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.journal_postings (owner_id, entry_id);
CREATE INDEX ON paisa360.journal_postings (owner_id, ledger_account_id, currency);

CREATE TABLE paisa360.debts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    account_id uuid,
    name text NOT NULL,
    currency paisa360.currency_code NOT NULL,
    original_principal paisa360.money_amount NOT NULL CHECK (original_principal > 0),
    minimum_payment paisa360.money_amount NOT NULL CHECK (minimum_payment >= 0),
    term_months integer NOT NULL CHECK (term_months > 0),
    originated_on date NOT NULL,
    UNIQUE (owner_id, id),
    UNIQUE (owner_id, id, currency),
    FOREIGN KEY (owner_id, account_id, currency)
        REFERENCES paisa360.accounts (owner_id, id, currency)
);
ALTER TABLE paisa360.debts ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.debts (owner_id, account_id, currency);

CREATE TABLE paisa360.rate_history (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    debt_id uuid NOT NULL,
    effective_from date NOT NULL,
    annual_rate numeric(12,8) NOT NULL CHECK (annual_rate >= 0 AND annual_rate <> 'NaN'),
    UNIQUE (owner_id, id),
    UNIQUE (owner_id, debt_id, effective_from),
    FOREIGN KEY (owner_id, debt_id)
        REFERENCES paisa360.debts (owner_id, id)
);
ALTER TABLE paisa360.rate_history ENABLE ROW LEVEL SECURITY;

CREATE TABLE paisa360.debt_payments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    debt_id uuid NOT NULL,
    entry_id uuid NOT NULL,
    effective_date date NOT NULL,
    currency paisa360.currency_code NOT NULL,
    amount paisa360.money_amount NOT NULL CHECK (amount > 0),
    UNIQUE (owner_id, id),
    FOREIGN KEY (owner_id, debt_id, currency)
        REFERENCES paisa360.debts (owner_id, id, currency),
    FOREIGN KEY (owner_id, entry_id)
        REFERENCES paisa360.journal_entries (owner_id, id)
);
ALTER TABLE paisa360.debt_payments ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.debt_payments (owner_id, debt_id, currency, effective_date);
CREATE INDEX ON paisa360.debt_payments (owner_id, entry_id);

CREATE TABLE paisa360.amortization_schedules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    debt_id uuid NOT NULL,
    as_of date NOT NULL,
    strategy text NOT NULL,
    inputs jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_id, id),
    FOREIGN KEY (owner_id, debt_id)
        REFERENCES paisa360.debts (owner_id, id)
);
ALTER TABLE paisa360.amortization_schedules ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.amortization_schedules (owner_id, debt_id, as_of DESC);

CREATE TABLE paisa360.budgets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    category_id uuid NOT NULL,
    period_start date NOT NULL CHECK (extract(day FROM period_start) = 1),
    currency paisa360.currency_code NOT NULL,
    planned_amount paisa360.money_amount NOT NULL CHECK (planned_amount >= 0),
    UNIQUE (owner_id, id),
    UNIQUE (owner_id, category_id, currency, period_start),
    FOREIGN KEY (owner_id, category_id)
        REFERENCES paisa360.categories (owner_id, id)
);
ALTER TABLE paisa360.budgets ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.budgets (owner_id, period_start);

CREATE TABLE paisa360.income (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    expected_on date NOT NULL,
    entry_id uuid,
    currency paisa360.currency_code NOT NULL,
    expected_amount paisa360.money_amount NOT NULL CHECK (expected_amount >= 0),
    UNIQUE (owner_id, id),
    FOREIGN KEY (owner_id, entry_id)
        REFERENCES paisa360.journal_entries (owner_id, id)
);
ALTER TABLE paisa360.income ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.income (owner_id, entry_id);
CREATE INDEX ON paisa360.income (owner_id, expected_on);

CREATE TABLE paisa360.goals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    name text NOT NULL,
    target_on date,
    currency paisa360.currency_code NOT NULL,
    target_amount paisa360.money_amount NOT NULL CHECK (target_amount > 0),
    UNIQUE (owner_id, id)
);
ALTER TABLE paisa360.goals ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.goals (owner_id, target_on);

CREATE TABLE paisa360.holdings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    account_id uuid NOT NULL,
    instrument_key text NOT NULL,
    effective_at timestamptz NOT NULL,
    currency paisa360.currency_code NOT NULL,
    quantity numeric(28,12) NOT NULL CHECK (quantity <> 'NaN'),
    unit_price numeric(28,12) CHECK (unit_price >= 0 AND unit_price <> 'NaN'),
    UNIQUE (owner_id, id),
    UNIQUE (owner_id, account_id, instrument_key, effective_at),
    FOREIGN KEY (owner_id, account_id)
        REFERENCES paisa360.accounts (owner_id, id)
);
ALTER TABLE paisa360.holdings ENABLE ROW LEVEL SECURITY;

CREATE TABLE paisa360.webhook_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    connection_id uuid NOT NULL,
    delivery_key text NOT NULL,
    kind text NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_id, id),
    UNIQUE (owner_id, connection_id, delivery_key),
    FOREIGN KEY (owner_id, connection_id)
        REFERENCES paisa360.provider_connections (owner_id, id)
);
ALTER TABLE paisa360.webhook_events ENABLE ROW LEVEL SECURITY;

CREATE TABLE paisa360.outbox (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    kind text NOT NULL,
    payload jsonb NOT NULL,
    idempotency_key text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    available_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    UNIQUE (owner_id, id),
    UNIQUE (owner_id, idempotency_key)
);
ALTER TABLE paisa360.outbox ENABLE ROW LEVEL SECURITY;

CREATE TABLE paisa360.sync_jobs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    connection_id uuid NOT NULL,
    request_key text NOT NULL,
    status text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_id, id),
    UNIQUE (owner_id, connection_id, request_key),
    FOREIGN KEY (owner_id, connection_id)
        REFERENCES paisa360.provider_connections (owner_id, id)
);
ALTER TABLE paisa360.sync_jobs ENABLE ROW LEVEL SECURITY;

CREATE TABLE paisa360.audit_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES paisa360.users(id),
    actor_id uuid,
    action text NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_id, id),
    FOREIGN KEY (actor_id) REFERENCES paisa360.users(id)
);
ALTER TABLE paisa360.audit_logs ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON paisa360.audit_logs (actor_id);
CREATE INDEX ON paisa360.audit_logs (owner_id, recorded_at DESC);

CREATE INDEX ON paisa360.outbox (available_at, id) WHERE published_at IS NULL;

REVOKE ALL ON ALL TABLES IN SCHEMA paisa360 FROM PUBLIC, anon, authenticated, service_role;
