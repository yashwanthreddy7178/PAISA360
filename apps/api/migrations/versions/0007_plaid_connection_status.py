"""Store the last reported Plaid consent expiry and repair status."""

from alembic import op

revision = "0007_plaid_connection_status"
down_revision = "0006_plaid_sync_cursor"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE paisa360.provider_connections
            ADD COLUMN plaid_repair_required boolean NOT NULL DEFAULT false,
            ADD COLUMN plaid_consent_expires_at timestamptz,
            ADD COLUMN plaid_repair_checked_at timestamptz
    """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE paisa360.provider_connections
            DROP COLUMN plaid_repair_required,
            DROP COLUMN plaid_consent_expires_at,
            DROP COLUMN plaid_repair_checked_at
    """)
