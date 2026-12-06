"""Record balance source and historical valuation references."""

from alembic import op

revision = "0003_balance_snapshots"
down_revision = "0002_reconciliation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE paisa360.balance_snapshots
            ADD COLUMN source text NOT NULL DEFAULT 'legacy',
            ADD COLUMN fx_rate_id uuid REFERENCES paisa360.fx_rates(id),
            ADD CONSTRAINT balance_snapshots_source_nonempty CHECK (btrim(source) <> ''),
            DROP CONSTRAINT balance_snapshots_owner_id_account_id_currency_effective_at_key,
            ADD CONSTRAINT balance_snapshots_report_key
                UNIQUE (owner_id, account_id, currency, effective_at, observed_at, source)
    """)
    op.execute("ALTER TABLE paisa360.balance_snapshots ALTER COLUMN source DROP DEFAULT")
    op.execute("""
        CREATE INDEX balance_snapshots_latest_idx
            ON paisa360.balance_snapshots (owner_id, account_id, effective_at DESC, observed_at DESC, id DESC)
    """)
    op.execute("CREATE INDEX ON paisa360.balance_snapshots (fx_rate_id)")


def downgrade() -> None:
    raise RuntimeError("Balance provenance is financial data. Restore a backup or forward-fix.")
