"""Private storage for revocable hosted owner sessions."""

from alembic import op

revision = "0017_owner_sessions"
down_revision = "0016_bill_reminders"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE SCHEMA paisa360_auth;
        REVOKE ALL ON SCHEMA paisa360_auth FROM PUBLIC, anon, authenticated, service_role;
        CREATE TABLE paisa360_auth.owner_sessions (
            digest varchar(64) PRIMARY KEY CHECK (digest ~ '^[0-9a-f]{64}$'),
            owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
            expires bigint NOT NULL
        );
        CREATE INDEX owner_sessions_expires_idx ON paisa360_auth.owner_sessions (expires);
        ALTER TABLE paisa360_auth.owner_sessions ENABLE ROW LEVEL SECURITY;
        REVOKE ALL ON paisa360_auth.owner_sessions FROM PUBLIC, anon, authenticated, service_role
    """)


def downgrade() -> None:
    op.drop_table("owner_sessions", schema="paisa360_auth")
    op.execute("DROP SCHEMA paisa360_auth")
