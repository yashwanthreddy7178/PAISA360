"""Track manual account opening provenance."""

from alembic import op

revision = "0008_manual_accounts"
down_revision = "0007_plaid_connection_status"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE paisa360.accounts
            ADD COLUMN opening_balance paisa360.money_amount,
            ADD COLUMN opened_on date,
            ADD CONSTRAINT manual_account_opening CHECK (
                (opening_balance IS NULL AND opened_on IS NULL) OR
                (opening_balance IS NOT NULL AND opened_on IS NOT NULL
                    AND connection_id IS NULL)
            )
    """)


def downgrade() -> None:
    raise RuntimeError("Manual account opening provenance must be preserved. Forward-fix instead.")
