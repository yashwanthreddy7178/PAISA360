"""Add manual holdings to the existing holdings table."""

from alembic import op

revision = "0013_manual_holdings"
down_revision = "0012_linked_account_kind"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE paisa360.holdings
            ALTER COLUMN account_id DROP NOT NULL,
            ADD COLUMN acquisition_cost numeric(28,12),
            ADD COLUMN asset_class text,
            ADD COLUMN country text,
            ADD COLUMN price_as_of timestamptz,
            ADD CONSTRAINT manual_holding_details CHECK (
                account_id IS NOT NULL OR (
                    acquisition_cost IS NOT NULL AND acquisition_cost >= 0
                    AND acquisition_cost <> 'NaN' AND quantity > 0
                    AND asset_class IS NOT NULL AND country IS NOT NULL
                    AND ((unit_price IS NULL) = (price_as_of IS NULL))
                )
            );
        CREATE INDEX holdings_manual_owner_idx ON paisa360.holdings (owner_id, instrument_key, id)
            WHERE account_id IS NULL
    """)


def downgrade() -> None:
    raise RuntimeError("Manual holdings must be preserved.")
