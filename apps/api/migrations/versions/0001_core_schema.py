"""Install the reviewed PostgreSQL baseline from PFA1-40."""

from pathlib import Path

from alembic import op

revision = "0001_core_schema"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    source = Path(__file__).resolve().parents[2] / "db" / "schema-design.sql"
    op.execute(source.read_text(encoding="utf-8").rstrip().removesuffix(";"))


def downgrade() -> None:
    raise RuntimeError("The baseline contains financial records. Restore a backup or forward-fix.")
