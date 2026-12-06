-- Run after schema-design.sql in the same transaction. All rows are synthetic.
DO $schema_checks$
DECLARE
    owner_a constant uuid := '10000000-0000-4000-8000-000000000001';
    owner_b constant uuid := '10000000-0000-4000-8000-000000000002';
    institution uuid;
    connection_a uuid;
    connection_b uuid;
    account_a uuid;
    account_b uuid;
    account_c uuid;
    observation_a uuid;
    ledger_a uuid;
    ledger_b uuid;
    entry_a uuid;
    rejected_constraint text;
BEGIN
    INSERT INTO auth.users (id) VALUES (owner_a), (owner_b);
    INSERT INTO paisa360.users (id) VALUES (owner_a), (owner_b);
    INSERT INTO paisa360.institutions (provider, external_id, name)
        VALUES ('synthetic', 'institution-1', 'Synthetic bank') RETURNING id INTO institution;
    INSERT INTO paisa360.provider_connections
        (owner_id, institution_id, provider, provider_environment, external_id)
        VALUES (owner_a, institution, 'synthetic', 'sandbox', 'item-1') RETURNING id INTO connection_a;
    INSERT INTO paisa360.provider_connections
        (owner_id, institution_id, provider, provider_environment, external_id)
        VALUES (owner_b, institution, 'synthetic', 'sandbox', 'item-2') RETURNING id INTO connection_b;
    INSERT INTO paisa360.accounts (owner_id, connection_id, external_id, name, currency)
        VALUES (owner_a, connection_a, 'account-1', 'Synthetic A', 'USD') RETURNING id INTO account_a;
    INSERT INTO paisa360.accounts (owner_id, connection_id, external_id, name, currency)
        VALUES (owner_b, connection_b, 'account-1', 'Synthetic B', 'USD') RETURNING id INTO account_b;
    INSERT INTO paisa360.accounts (owner_id, name, currency)
        VALUES (owner_a, 'Synthetic manual', 'USD') RETURNING id INTO account_c;
    INSERT INTO paisa360.provider_observations
        (owner_id, account_id, external_id, effective_date, currency, original_amount, status)
        VALUES (owner_a, account_a, 'txn-1', '2026-01-05', 'USD', 40.00, 'posted') RETURNING id INTO observation_a;
    INSERT INTO paisa360.provider_observations
        (owner_id, account_id, external_id, effective_date, currency, original_amount, status)
        VALUES (owner_b, account_b, 'txn-1', '2026-01-05', 'USD', 40.00, 'posted');
    INSERT INTO paisa360.transactions
        (owner_id, account_id, observation_id, effective_date, currency, amount, kind)
        VALUES (owner_a, account_a, observation_a, '2026-01-05', 'USD', 40.00, 'expense');
    INSERT INTO paisa360.ledger_accounts (owner_id, account_id, name, currency, kind)
        VALUES (owner_a, account_a, 'Synthetic ledger A', 'USD', 'asset') RETURNING id INTO ledger_a;
    INSERT INTO paisa360.ledger_accounts (owner_id, account_id, name, currency, kind)
        VALUES (owner_b, account_b, 'Synthetic ledger B', 'USD', 'asset') RETURNING id INTO ledger_b;
    INSERT INTO paisa360.journal_entries (owner_id, effective_date)
        VALUES (owner_a, '2026-01-05') RETURNING id INTO entry_a;
    INSERT INTO paisa360.journal_postings (owner_id, entry_id, ledger_account_id, currency, amount)
        VALUES (owner_a, entry_a, ledger_a, 'USD', 40.00),
               (owner_a, entry_a, ledger_a, 'USD', -40.00);

    -- TC-DB-002: valid parent rows owned by another user are rejected.
    BEGIN
        INSERT INTO paisa360.accounts (owner_id, connection_id, external_id, name, currency)
            VALUES (owner_b, connection_a, 'account-2', 'Cross-owner account', 'USD');
        RAISE EXCEPTION 'TC-DB-002 accepted a cross-owner provider connection';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO paisa360.transactions
            (owner_id, account_id, destination_account_id, effective_date, currency, amount, kind)
            VALUES (owner_a, account_a, account_b, '2026-01-05', 'USD', 40.00, 'transfer');
        RAISE EXCEPTION 'TC-DB-002 accepted a cross-owner transfer destination';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        UPDATE paisa360.transactions SET account_id = account_c WHERE observation_id = observation_a;
        RAISE EXCEPTION 'TC-DB-002 accepted an observation from a different account';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO paisa360.journal_postings (owner_id, entry_id, ledger_account_id, currency, amount)
            VALUES (owner_a, entry_a, ledger_b, 'USD', -40.00);
        RAISE EXCEPTION 'TC-DB-002 accepted a cross-owner posting';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO paisa360.journal_postings (owner_id, entry_id, ledger_account_id, currency, amount)
            VALUES (owner_a, entry_a, ledger_a, 'INR', -40.00);
        RAISE EXCEPTION 'TC-DB-002 accepted a posting with a mismatched currency';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;

    -- TC-DB-003: new row IDs and a different owner cannot disguise the same provider item.
    BEGIN
        INSERT INTO paisa360.provider_connections
            (owner_id, institution_id, provider, provider_environment, external_id)
            VALUES (owner_b, institution, 'synthetic', 'sandbox', 'item-1');
        RAISE EXCEPTION 'TC-DB-003 accepted a duplicate provider item';
    EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
        IF rejected_constraint <> 'provider_connections_source_key' THEN RAISE; END IF;
    END;
    BEGIN
        INSERT INTO paisa360.provider_observations
            (owner_id, account_id, external_id, effective_date, currency, original_amount, status)
            VALUES (owner_a, account_a, 'txn-1', '2026-01-06', 'USD', 45.00, 'posted');
        RAISE EXCEPTION 'TC-DB-003 accepted a duplicate provider transaction';
    EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
        IF rejected_constraint <> 'provider_observations_source_key' THEN RAISE; END IF;
    END;

    IF EXISTS (
        SELECT 1 FROM pg_class AS relation
        JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = 'paisa360' AND relation.relkind = 'r'
          AND (NOT relation.relrowsecurity
               OR has_table_privilege('anon', relation.oid, 'SELECT')
               OR has_table_privilege('authenticated', relation.oid, 'SELECT')
               OR has_table_privilege('service_role', relation.oid, 'SELECT'))
    ) THEN
        RAISE EXCEPTION 'Paisa360 tables must have RLS enabled and deny Data API roles';
    END IF;
END;
$schema_checks$;

SELECT 'TC-DB-002 PASS | TC-DB-003 PASS | Data API role access PASS' AS schema_validation;
