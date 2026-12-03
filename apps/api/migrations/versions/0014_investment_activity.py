"""Store owner-entered investment activity."""

from alembic import op

revision = "0014_investment_activity"
down_revision = "0013_manual_holdings"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE paisa360.investment_activity (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            owner_id uuid NOT NULL REFERENCES paisa360.users(id),
            kind text NOT NULL CHECK (kind IN ('sale', 'dividend', 'contribution')),
            occurred_on date NOT NULL,
            currency paisa360.currency_code NOT NULL,
            amount paisa360.money_amount NOT NULL CHECK (amount >= 0),
            disposed_cost paisa360.money_amount CHECK (disposed_cost >= 0),
            CHECK ((kind = 'sale') = (disposed_cost IS NOT NULL)),
            CHECK (kind = 'sale' OR amount > 0)
        );
        CREATE INDEX ON paisa360.investment_activity (owner_id, occurred_on, id);
        ALTER TABLE paisa360.investment_activity ENABLE ROW LEVEL SECURITY;
        REVOKE ALL ON paisa360.investment_activity FROM PUBLIC, anon, authenticated, service_role
    """)


def downgrade() -> None:
    raise RuntimeError("Investment activity must be preserved.")
