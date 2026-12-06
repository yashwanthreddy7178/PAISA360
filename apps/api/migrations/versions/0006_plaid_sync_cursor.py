"""Store the committed Plaid Transactions cursor on each connection."""

from alembic import op

revision = "0006_plaid_sync_cursor"
down_revision = "0005_plaid_exchange_digest"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE paisa360.provider_connections
            ADD COLUMN plaid_sync_cursor text,
            ADD CONSTRAINT provider_connections_plaid_cursor_check CHECK (
                plaid_sync_cursor IS NULL OR provider = 'plaid'
            )
    """)


def downgrade() -> None:
    raise RuntimeError("Removing the cursor would lose Plaid sync progress. Forward-fix instead.")
