"""Store merchant labels and explicit category overrides."""

from alembic import op

revision = "0009_transaction_categories"
down_revision = "0008_manual_accounts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE paisa360.transactions
            ADD COLUMN merchant text,
            ADD COLUMN category_overridden boolean NOT NULL DEFAULT false
    """)


def downgrade() -> None:
    raise RuntimeError("Transaction categorization provenance must be preserved.")
