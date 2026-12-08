"""Let an owner close a stored debt while keeping its rates, payments and schedules."""

from alembic import op

revision = "0019_debt_closing"
down_revision = "0018_api_role"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE paisa360.debts
            ADD COLUMN closed_on date,
            ADD CONSTRAINT debts_closed_on_check
                CHECK (closed_on IS NULL OR closed_on >= originated_on)
    """)


def downgrade() -> None:
    op.execute("ALTER TABLE paisa360.debts DROP COLUMN closed_on")
