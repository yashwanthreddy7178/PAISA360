"""Persist the digest of a redeemed public token for replay handling."""

from alembic import op

revision = "0005_plaid_exchange_digest"
down_revision = "0004_plaid_token_ciphertext"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE paisa360.provider_connections
            ADD COLUMN plaid_public_token_digest text,
            ADD CONSTRAINT provider_connections_plaid_digest_check CHECK (
                plaid_public_token_digest IS NULL OR (
                    provider = 'plaid' AND plaid_public_token_digest ~ '^[a-f0-9]{64}$'
                )
            )
    """)
    op.execute("""
        CREATE UNIQUE INDEX provider_connections_plaid_digest_key
            ON paisa360.provider_connections (plaid_public_token_digest)
            WHERE plaid_public_token_digest IS NOT NULL
    """)


def downgrade() -> None:
    raise RuntimeError(
        "Removing the digest would break exchange replay handling. Forward-fix instead."
    )
