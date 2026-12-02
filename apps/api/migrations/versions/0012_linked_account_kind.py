"""Preserve provider account type for consolidated reporting."""

from alembic import op

revision = "0012_linked_account_kind"
down_revision = "0011_recurring_expenses"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE paisa360.accounts ADD COLUMN linked_kind text
            CHECK (linked_kind IS NULL OR
                   (connection_id IS NOT NULL AND linked_kind IN ('asset', 'liability')))
    """)


def downgrade() -> None:
    op.execute("ALTER TABLE paisa360.accounts DROP COLUMN linked_kind")
