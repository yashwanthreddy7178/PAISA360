"""Track reconciliation matches and provider provenance."""

from alembic import op

revision = "0002_reconciliation"
down_revision = "0001_core_schema"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE paisa360.transactions
            ADD COLUMN refund_of_id uuid,
            ADD CONSTRAINT transactions_refund_owner_fk FOREIGN KEY (owner_id, refund_of_id)
                REFERENCES paisa360.transactions (owner_id, id),
            ADD CONSTRAINT transactions_refund_shape
                CHECK (refund_of_id IS NULL OR (id <> refund_of_id AND kind = 'expense' AND amount < 0))
    """)
    op.execute("""
        ALTER TABLE paisa360.provider_observations
            ADD COLUMN intent text CHECK (intent IN ('activity', 'transfer', 'refund')),
            ADD COLUMN related_account_id uuid,
            ADD COLUMN related_external_id text,
            ADD COLUMN pending_external_id text,
            ADD COLUMN previous_pending_amount paisa360.money_amount,
            ADD COLUMN previous_pending_date date,
            ADD COLUMN canonical_id uuid,
            ADD COLUMN review_reason text,
            ADD CONSTRAINT observations_related_account_fk FOREIGN KEY (owner_id, related_account_id)
                REFERENCES paisa360.accounts (owner_id, id),
            ADD CONSTRAINT observations_canonical_owner_fk FOREIGN KEY (owner_id, canonical_id)
                REFERENCES paisa360.transactions (owner_id, id),
            ADD CONSTRAINT observations_related_pair CHECK (
                (related_account_id IS NULL) = (related_external_id IS NULL)
            ),
            ADD CONSTRAINT observations_pending_snapshot_pair CHECK (
                (previous_pending_amount IS NULL) = (previous_pending_date IS NULL)
            )
    """)
    op.execute("""
        UPDATE paisa360.provider_observations AS source
        SET canonical_id = canonical.id
        FROM paisa360.transactions AS canonical
        WHERE source.owner_id = canonical.owner_id AND source.id = canonical.observation_id
    """)
    op.execute("CREATE INDEX ON paisa360.transactions (owner_id, refund_of_id)")
    op.execute("CREATE INDEX ON paisa360.provider_observations (owner_id, related_account_id)")
    op.execute("CREATE INDEX ON paisa360.provider_observations (owner_id, canonical_id)")
    op.execute("""
        CREATE INDEX ON paisa360.provider_observations (owner_id, account_id, pending_external_id)
            WHERE pending_external_id IS NOT NULL
    """)
    op.execute("""
        CREATE INDEX ON paisa360.provider_observations (owner_id, status, id)
            WHERE canonical_id IS NULL AND intent IS NOT NULL
    """)


def downgrade() -> None:
    raise RuntimeError(
        "Reconciliation links are financial records. Restore a backup or forward-fix."
    )
