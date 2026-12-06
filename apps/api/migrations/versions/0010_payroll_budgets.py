"""Persist payroll detail and monthly budget rollover preferences."""

from alembic import op

revision = "0010_payroll_budgets"
down_revision = "0009_transaction_categories"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE paisa360.income
            ADD COLUMN account_id uuid,
            ADD COLUMN period_start date,
            ADD COLUMN period_end date,
            ADD COLUMN gross paisa360.money_amount,
            ADD COLUMN deductions jsonb,
            ADD COLUMN received_on date,
            ADD FOREIGN KEY (owner_id, account_id, currency)
                REFERENCES paisa360.accounts (owner_id, id, currency),
            ADD CHECK ((account_id IS NULL AND period_start IS NULL AND period_end IS NULL
                        AND gross IS NULL AND deductions IS NULL AND received_on IS NULL)
                OR (account_id IS NOT NULL AND period_start IS NOT NULL AND period_end IS NOT NULL
                    AND period_start <= period_end AND gross IS NOT NULL AND gross >= expected_amount
                    AND deductions IS NOT NULL AND ((received_on IS NULL) = (entry_id IS NULL))));
        ALTER TABLE paisa360.budgets ADD COLUMN rollover boolean NOT NULL DEFAULT false
    """)


def downgrade() -> None:
    raise RuntimeError("Payroll detail and rollover preferences must be preserved.")
