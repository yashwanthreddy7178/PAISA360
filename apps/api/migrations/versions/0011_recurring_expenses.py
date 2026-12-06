"""Store owner decisions about recurring expense suggestions."""

from alembic import op

revision = "0011_recurring_expenses"
down_revision = "0010_payroll_budgets"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE paisa360.recurring_expenses (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            owner_id uuid NOT NULL REFERENCES paisa360.users (id),
            account_id uuid NOT NULL,
            merchant_key text NOT NULL,
            merchant text NOT NULL,
            currency paisa360.currency_code NOT NULL,
            amount paisa360.money_amount NOT NULL CHECK (amount > 0),
            next_on date NOT NULL,
            dismissed boolean NOT NULL,
            UNIQUE (owner_id, account_id, merchant_key),
            FOREIGN KEY (owner_id, account_id, currency)
                REFERENCES paisa360.accounts (owner_id, id, currency)
        );
        ALTER TABLE paisa360.recurring_expenses ENABLE ROW LEVEL SECURITY;
        REVOKE ALL ON paisa360.recurring_expenses FROM PUBLIC, anon, authenticated, service_role
    """)


def downgrade() -> None:
    raise RuntimeError("Recurring expense decisions must be preserved.")
