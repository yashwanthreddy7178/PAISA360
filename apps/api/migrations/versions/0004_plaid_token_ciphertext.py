"""Add encrypted access token storage for Plaid connections."""

from alembic import op

revision = "0004_plaid_token_ciphertext"
down_revision = "0003_balance_snapshots"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE paisa360.provider_connections
            ADD COLUMN plaid_token_ciphertext text,
            ADD CONSTRAINT provider_connections_plaid_ciphertext_check CHECK (
                plaid_token_ciphertext IS NULL OR (
                    provider = 'plaid'
                    AND plaid_token_ciphertext ~ '^v1[.][A-Za-z0-9_-]{1,32}[.][A-Za-z0-9_-]{39,}={0,2}$'
                )
            )
    """)


def downgrade() -> None:
    raise RuntimeError(
        "Dropping the ciphertext would remove Plaid credentials. Forward-fix instead."
    )
