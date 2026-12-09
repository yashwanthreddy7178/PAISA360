"""Drop outbox.published_at, which only a broker relay would have set.

The worker polls the outbox by status, so nothing ever wrote the column. Dropping it also
drops the partial index that 0001 created on it, which the worker's query couldn't use.
"""

from alembic import op

revision = "0020_drop_outbox_published_at"
down_revision = "0019_debt_closing"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE paisa360.outbox DROP COLUMN published_at")


def downgrade() -> None:
    op.execute("ALTER TABLE paisa360.outbox ADD COLUMN published_at timestamptz")
    op.execute("CREATE INDEX ON paisa360.outbox (available_at, id) WHERE published_at IS NULL")
