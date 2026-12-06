"""Store bill schedules and their settled occurrences."""

from alembic import op

revision = "0016_bill_reminders"
down_revision = "0015_goal_contributions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE paisa360.bill_schedules (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            owner_id uuid NOT NULL REFERENCES paisa360.users(id),
            name text NOT NULL,
            amount paisa360.money_amount NOT NULL CHECK (amount > 0),
            currency paisa360.currency_code NOT NULL,
            first_due_on date NOT NULL,
            recurrence text NOT NULL CHECK (recurrence IN ('once', 'weekly', 'monthly')),
            time_zone text NOT NULL,
            reminder_days integer NOT NULL CHECK (reminder_days BETWEEN 0 AND 30),
            reminders_enabled boolean NOT NULL,
            UNIQUE (owner_id, id)
        );
        CREATE TABLE paisa360.bill_settlements (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            owner_id uuid NOT NULL,
            bill_id uuid NOT NULL,
            due_on date NOT NULL,
            UNIQUE (owner_id, bill_id, due_on),
            FOREIGN KEY (owner_id, bill_id) REFERENCES paisa360.bill_schedules(owner_id, id)
        );
        ALTER TABLE paisa360.bill_schedules ENABLE ROW LEVEL SECURITY;
        ALTER TABLE paisa360.bill_settlements ENABLE ROW LEVEL SECURITY;
        REVOKE ALL ON paisa360.bill_schedules, paisa360.bill_settlements
            FROM PUBLIC, anon, authenticated, service_role
    """)


def downgrade() -> None:
    raise RuntimeError("Bill schedules and settlement markers must be preserved.")
