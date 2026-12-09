# PostgreSQL schema design

[PFA1-40](https://yashwanth91007178.atlassian.net/browse/PFA1-40) · [Database specification](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=360456)

The [reference DDL](../../apps/api/db/schema-design.sql) defines 29 tables. [PFA1-41](https://yashwanth91007178.atlassian.net/browse/PFA1-41) uses it as the initial Alembic revision. See [database migrations](../local-development.md#database-migrations) for commands and verification.

## Identity and ownership

Supabase Auth owns credentials and user identity. The application user UUID equals the primary key of `auth.users`. FastAPI issues a separate revocable application session and uses its verified owner ID in every owner-scoped read and write. Revision `0017_owner_sessions` added hosted session digests in the private `paisa360_auth` schema. The foreign key to `auth.users` restricts deletion until the application has handled retention and account removal. [Hosted owner sessions](../local-development.md#hosted-owner-sessions)

Application tables live in the private `paisa360` schema. The DDL enables RLS and revokes schema and table access from the Data API roles. Revision `0018_api_role` grants the API's table access to the `paisa360_api` role and adds a policy on each table that admits only that role. The API scopes rows to the owner in code. Each environment grants `paisa360_api` to its runtime login. Keep this schema outside the Data API’s exposed schemas. [Supabase user management](https://supabase.com/docs/guides/auth/managing-user-data) · [Supabase Data API security](https://supabase.com/docs/guides/api/securing-your-api)

All owner-scoped tables have a required owner and a unique `(owner_id, id)` target. Cross-table references carry the owner ID, plus the account or currency where those values must agree. This blocks cross-owner references at insert and update time. Authorization for reads still requires an owner predicate. Institutions and FX quotes are shared reference data.

## Entity relationships

Each owner-scoped table in these diagrams also references `users.id`. The diagrams show the relationships specific to each domain. The DDL lists the complete column and index definitions.

### Identity, banking and activity

```mermaid
erDiagram
    authUsers ||--o| users : identifies
    users ||--o| preferences : configures
    institutions ||--o{ providerConnections : services
    providerConnections ||--o{ consents : authorizes
    providerConnections o|--o{ accounts : connects
    accounts ||--o{ balanceSnapshots : tracks
    accounts ||--o{ providerObservations : sources
    accounts ||--o{ imports : receives
    accounts ||--o{ transactions : originates
    accounts o|--o{ transactions : receivesTransfer
    providerObservations o|--o| transactions : normalizes
    imports o|--o{ transactions : supplies
    categories o|--o{ transactions : classifies
    categories ||--o{ rules : targets
    transactions ||--o{ splits : allocates
    categories ||--o{ splits : classifies
```

### Ledger and planning

```mermaid
erDiagram
    accounts o|--o{ ledgerAccounts : maps
    transactions o|--o{ journalEntries : records
    fxRates o|--o{ journalEntries : values
    fxRates o|--o{ balanceSnapshots : values
    journalEntries o|--o| journalEntries : reverses
    journalEntries o|--o| journalEntries : replaces
    journalEntries ||--o{ journalPostings : contains
    ledgerAccounts ||--o{ journalPostings : receives
    accounts o|--o{ debts : backs
    debts ||--o{ rateHistory : accrues
    debts ||--o{ debtPayments : receives
    debts ||--o{ amortizationSchedules : projects
    journalEntries ||--o{ debtPayments : reconciles
    journalEntries o|--o{ income : reconciles
    categories ||--o{ budgets : plans
    accounts ||--o{ holdings : holds
    users ||--o{ goals : sets
```

### Operations

```mermaid
erDiagram
    providerConnections ||--o{ webhookEvents : receives
    providerConnections ||--o{ syncJobs : schedules
    users ||--o{ outbox : owns
    users ||--o{ auditLogs : owns
    users o|--o{ auditLogs : acts
```

The audit entity ID names a historical subject across modules. Audit events can outlive that subject. Store opaque secret references on provider connections and keep credentials and raw provider payloads out of operational metadata.

## Provider identity and query paths

| Record | Deduplication scope |
| --- | --- |
| Institution | Provider and provider institution ID |
| Provider connection | Provider, environment and provider item ID. This also protects item routing for ownerless webhook notifications. |
| Linked account | Owner, connection and provider account ID |
| Provider observation | Owner, account and provider transaction ID. A replay targets the same observation. |
| Canonical transaction | At most one per primary observation. Alembic revision `0002_reconciliation` adds links from pending observations and transfer counterparts to the same canonical row and backfills existing provenance. |
| Imports, webhooks and jobs | Import content fingerprint within the account, delivery key within the connection and request key within the connection, respectively |

Index prefixes support owner-scoped foreign key lookups, account activity, journal dates, balance history, debt rates, reporting periods and audit history. Migration 0020 dropped the unused `outbox.published_at` column and, with it, the pending-outbox partial index on it. The worker selects due jobs by status. Unique constraints supply the indexes for source deduplication.

## Financial precision and effective time

| Value | Representation |
| --- | --- |
| Monetary amounts | `NUMERIC(24,8)` and a USD or INR currency code. Preserve original signed provider values and use signed postings. |
| FX | Positive `NUMERIC(28,12)` quote units per base unit. Store source, effective time and recording time. A journal can reference the selected historical quote. Missing valuations remain incomplete. |
| Rates | `NUMERIC(12,8)` as an annual decimal fraction. Select the latest debt rate with `effective_from` on or before the accrual date. |
| Holdings | `NUMERIC(28,12)` for quantity, total acquisition cost, and unit price. Cost and price use the holding currency. Market value is quantity multiplied by the manual unit price with full decimal precision. A missing price yields an unavailable value. A recorded price includes its timestamp and manual provenance. |

Portfolio allocation uses the latest stored quote at valuation time for each required currency pair. Each grouping uses the same portfolio total. Cumulative rounding to two decimal places keeps percentages at 100% for a complete, positive valuation. Missing prices or quotes leave the allocation unavailable.
| Business dates | `DATE` for transaction and journal dates, debt changes and reporting periods. Rules and consent use inclusive starts and exclusive ends. |
| Observations and system events | `TIMESTAMPTZ` for source observation, FX quote and system event times. Balance reports keep separate effective and observation times for historical reads and freshness. |

Python uses `Decimal` and API money amounts remain decimal strings. Apply currency rounding at the use-case boundary before writing posted amounts. Journal writes use one transaction per unit of work. The journal adapter checks per-currency balancing and exposes append-only writes. Corrections add linked entries and audit records. The DDL enforces ownership and currency compatibility for journal references.

## Verification

Run [schema-design-checks.sql](../../tests/db/schema-design-checks.sql) after the reference DDL in the same transaction. It expects a disposable Supabase-compatible database with `auth.users(id)` and the Supabase Data API roles available. Use `ON_ERROR_STOP` when running with psql. From the repository root, with the connection configured privately through libpq:

```powershell
psql -X -v ON_ERROR_STOP=1 -c "BEGIN" -f apps/api/db/schema-design.sql -f tests/db/schema-design-checks.sql -c "ROLLBACK"
```

| Check | Environment and fixture | Result |
| --- | --- | --- |
| TC-DB-002 | Hosted Supabase PostgreSQL 17, rolled-back transaction, two synthetic owners with valid accounts and ledger rows | Passed. Rejected cross-owner connections, transfer destinations and postings, plus mismatched account provenance and posting currency. |
| TC-DB-003 | Same transaction, repeated synthetic item and transaction IDs with fresh row IDs | Passed. Rejected repeated item IDs across owners and repeated transaction IDs within the account. Accepted reused IDs in independent account scopes. |
| Data API access | Same transaction, RLS and table read privilege checks | Passed. The final query confirmed the validation schema was rolled back. |
