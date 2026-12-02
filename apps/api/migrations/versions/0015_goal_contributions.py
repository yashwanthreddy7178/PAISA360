"""Add contribution records and forecast assumptions for financial goals."""

from alembic import op

revision = "0015_goal_contributions"
down_revision = "0014_investment_activity"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE paisa360.goals
            ADD COLUMN kind text NOT NULL DEFAULT 'custom'
                CHECK (kind IN ('custom', 'emergency_fund', 'debt_free')),
            ADD COLUMN monthly_assumption paisa360.money_amount CHECK (monthly_assumption > 0);
        CREATE TABLE paisa360.goal_contributions (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            owner_id uuid NOT NULL,
            goal_id uuid NOT NULL,
            occurred_on date NOT NULL,
            amount paisa360.money_amount NOT NULL CHECK (amount > 0),
            FOREIGN KEY (owner_id, goal_id) REFERENCES paisa360.goals(owner_id, id)
        );
        CREATE INDEX ON paisa360.goal_contributions (owner_id, goal_id, occurred_on, id);
        ALTER TABLE paisa360.goal_contributions ENABLE ROW LEVEL SECURITY;
        REVOKE ALL ON paisa360.goal_contributions FROM PUBLIC, anon, authenticated, service_role
    """)


def downgrade() -> None:
    raise RuntimeError("Goal contributions must be preserved.")
