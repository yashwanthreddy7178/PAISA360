"""Give the API's database login its table access through one group role.

Every table keeps RLS on and stays closed to the Supabase Data API roles. The
API scopes rows to the owner in code, so the policies only admit the role.
Each environment grants paisa360_api to its runtime login once.
"""

from alembic import op

revision = "0018_api_role"
down_revision = "0017_owner_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Roles are shared by every database in the cluster, so reuse one that exists.
    op.execute("""
        DO $role$
        BEGIN
            IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'paisa360_api') THEN
                CREATE ROLE paisa360_api NOLOGIN;
            END IF;
        END
        $role$
    """)
    op.execute("""
        GRANT USAGE ON SCHEMA paisa360, paisa360_auth TO paisa360_api;
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA paisa360 TO paisa360_api;
        -- The API only appends audit records.
        REVOKE UPDATE, DELETE ON paisa360.audit_logs FROM paisa360_api;
        GRANT SELECT, INSERT, DELETE ON paisa360_auth.owner_sessions TO paisa360_api;
        DO $policies$
        DECLARE
            target record;
        BEGIN
            FOR target IN
                SELECT n.nspname, c.relname
                FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname IN ('paisa360', 'paisa360_auth') AND c.relkind IN ('r', 'p')
            LOOP
                EXECUTE 'CREATE POLICY api_access ON '
                    || quote_ident(target.nspname) || '.' || quote_ident(target.relname)
                    || ' TO paisa360_api USING (true) WITH CHECK (true)';
            END LOOP;
        END
        $policies$
    """)


def downgrade() -> None:
    # Keep the role: it belongs to the cluster, and runtime logins may still be members.
    op.execute("""
        DO $policies$
        DECLARE
            target record;
        BEGIN
            FOR target IN
                SELECT schemaname, tablename FROM pg_policies
                WHERE policyname = 'api_access' AND schemaname IN ('paisa360', 'paisa360_auth')
            LOOP
                EXECUTE 'DROP POLICY api_access ON '
                    || quote_ident(target.schemaname) || '.' || quote_ident(target.tablename);
            END LOOP;
        END
        $policies$;
        REVOKE ALL ON ALL TABLES IN SCHEMA paisa360, paisa360_auth FROM paisa360_api;
        REVOKE USAGE ON SCHEMA paisa360, paisa360_auth FROM paisa360_api
    """)
