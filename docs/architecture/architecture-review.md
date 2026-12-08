# Paisa360 architecture review

Review draft for [PFA1-17](https://yashwanth91007178.atlassian.net/browse/PFA1-17). The architecture supports the private-owner manual finance MVP first, then read-only US bank linking in Plaid Sandbox. The diagrams describe the proposed system through the Sandbox phase. [Requirements](../requirements.md) · [Architecture baseline](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=557075)

## Architecture decisions

All six decisions are **Proposed**. Owner review is pending for each decision. For each ADR, Yashwanth can record the outcome (accept, revise, or defer), date, and any conditions on PFA1-17.

| ADR | Decision and rationale | Alternatives considered | Consequences and review checks |
| --- | --- | --- | --- |
| ADR-001 | Use a modular monolith for the financial backend. A single backend keeps early operations manageable and simplifies transactions across related use cases. | Independently deployed services offer independent scaling and release schedules but add network contracts and distributed transaction concerns. | Keep identity, accounts, ledger, planning, and integrations behind explicit module interfaces. Adapters implement ports, and workers call application use cases. Review import direction and cross-module write ownership. |
| ADR-002 | Use PostgreSQL and decimal arithmetic for durable, auditable financial records. Database transactions and constraints protect related writes. | Integer minor units suit fixed-precision amounts but need separate precision rules for rates, quantities, and intermediate calculations. | Define currency scales and rounding points. Preserve original amounts and rate provenance. Verify balanced journals, atomic rejection of invalid postings, and incomplete valuation when FX rates are missing. |
| ADR-003 | Put bank providers behind adapters so provider-specific data and failures stay outside the finance domain. | Calling the Plaid SDK directly from use cases is quicker initially but spreads provider types and behavior into core code. | Keep the first adapter narrow. Normalize provider data, preserve source identifiers, and test with synthetic fixtures. An India aggregator adapter depends on authorized partner eligibility. |
| ADR-004 | Keep bank connectivity read-only to meet tracking needs with limited provider permissions. | Manual-only data entry avoids provider exposure but omits linked accounts. Payment-enabled connectivity adds money movement outside product scope. | Start with Sandbox accounts and transactions. Review provider products, consent, repair and disconnect, and verify that browser responses omit access tokens. |
| ADR-005 | Persist background work in a PostgreSQL transactional outbox so the state change and job intent commit together. | Publishing directly to Redis can lose work between database commit and broker publication. Polling and processing directly from PostgreSQL is a simpler alternative if broker operations become unnecessary. | Introduce Redis/Celery with background sync. Design for at-least-once delivery and idempotent processing. Verify a replay creates zero duplicate postings and advances the cursor only after the matching changes commit. |
| ADR-006 | Promote immutable artifacts so E3 runs the same release content validated in E2. | Rebuilding separately per environment allows build-time variation and weakens evidence that the validated artifact is the deployed one. | Keep environment settings and secrets external to the artifact. Compare E2 and E3 digests and record owner approval before E3 deployment. Review how browser-visible Next.js configuration stays compatible with a single build. |

## Accounts and ledger module boundaries

Accounts and ledger split their code into layers under `apps/api/src/paisa360_api/modules/<feature>`, and so do transactions and jobs. Domain contains standard-library financial types. Application owns use cases and ports and depends on domain. Infrastructure implements application ports for persistence or external services. Presentation holds HTTP request models. Both outer layers can use their own domain and application packages. Wire adapters to use cases in the API composition root.

`AccountRepository` scopes account lookup to the authenticated owner. `JournalRepository` scopes journal lookup the same way and stages new entries and postings in the caller's transaction. The ledger owns its journal and posting types. A posting refers to an account by ID, so ledger does not import the accounts module. Posting rules and database transaction enforcement belong to the subsequent ledger and persistence work.

The installed-wheel architecture tests check imports inside each layer, including relative imports. They reject framework and provider imports in domain and application, dependencies from inner layers to outer layers, and direct imports between feature modules. Run `python -m unittest discover -s tests -v` with the wheel installed. The [monorepo smoke workflow](../../.github/workflows/monorepo-smoke.yml) uploads those results and the TC-BE-006 contract check as `api-foundation-<sha>`. [PFA1-33](https://yashwanth91007178.atlassian.net/browse/PFA1-33)

## One package per feature

Decision for [PFA1-133](https://yashwanth91007178.atlassian.net/browse/PFA1-133): every API feature is one package under `modules/`, and features keep the layers above only where they have their own financial model.

Before this change, accounts, ledger, transactions and jobs used layers, while the other features were 34 files at the package root. Plaid's exchange and sync steps also sat in `persistence/`. A feature such as debts was spread across six root files.

| Option | Outcome |
| --- | --- |
| Put every feature in four layers | Rejected. Moving budgets, bills, goals and the other route files behind ports and adapters means rewriting them, not moving them. That risks behaviour for no user-visible gain, and small features would need four folders for one file. |
| One package per feature, with no layers | Rejected. It would drop the ADR-001 import checks that keep the ledger and accounts free of frameworks and of each other. |
| One package per feature, with layers where a feature has its own model | Chosen. Features are found by name, and the layer checks stay where they protect financial rules. |

Consequences:

- The package root holds only shared code: entry points, settings, sign-in, dependencies, errors, decimals, shared request types (`api_types.py`) and the `UnitOfWork` interface. `persistence/` holds only the ORM models, database sessions and the SQL unit of work. The architecture test fails if a feature file is added to either.
- A feature's top-level files, such as `routes.py`, may import other features. For example, the dashboard in `reports/` reads budgets and recurring-expense suggestions. Layer folders still may not import other features.
- A new feature starts as `modules/<feature>/routes.py`, and adds layers when it has a model worth isolating.
- Routes, operation IDs, responses and the OpenAPI document are unchanged. Logger names follow module paths, so logs from Plaid Link and the initial sync now come from `paisa360_api.modules.plaid.link` and `paisa360_api.modules.plaid.initial_sync`.

[apps/api/README.md](../../apps/api/README.md) maps each feature to its package.

## Dependency injection and transactions

Pass `ApiDependencies` to `create_app` to supply a bank provider and a unit-of-work factory. The factory enters one database transaction per handler that needs a repository, binds both repositories to it, and releases its resources on exit. Declare repositories with `Depends(get_account_repository)` and `Depends(get_journal_repository)`. Both share the same function-scoped unit of work. The dependency commits before FastAPI sends the response and rolls back if the handler or commit raises. Raise errors from a handler to trigger rollback. Keep repository writes staged until the unit of work commits.

`Depends(get_bank_provider)` exposes the configured read-only provider port without opening a database transaction. Pass an adapter to the app factory or use FastAPI's `dependency_overrides` in tests. Dependencies return HTTP 503 when their adapters are unconfigured. The PostgreSQL and Plaid implementations can plug into these contracts as they are introduced.

TC-BE-005 tests atomic writes with an in-memory SQLite transaction and synthetic records, including a rollback when the handler raises and when a deferred constraint rejects the commit. The [monorepo smoke workflow](../../.github/workflows/monorepo-smoke.yml) uploads the installed-wheel results as `api-foundation-<sha>`. [PFA1-34](https://yashwanth91007178.atlassian.net/browse/PFA1-34)

## C4 system context

```mermaid
flowchart LR
    Owner["Person · Private owner"]
    subgraph Scope["Paisa360 system boundary"]
        App["Software system · Paisa360"]
    end
    Plaid["External system · Plaid and supported US institutions"]
    FX["External system · FX rate source (selection pending)"]
    Owner -->|"HTTPS · tracks and reviews finances"| App
    Owner -->|"Completes bank consent via Plaid Link"| Plaid
    App -->|"HTTPS · read-only account and transaction requests"| Plaid
    Plaid -->|"HTTPS · signed webhook notifications"| App
    App -->|"Requests exchange rates"| FX
```

## C4 containers

```mermaid
flowchart LR
    Browser["Owner browser"]
    Plaid["Plaid"]
    FX["FX rate source"]
    Obs["Restricted observability"]
    subgraph App["Paisa360 system boundary"]
        Web["Web · Next.js PWA"]
        API["API · FastAPI modular monolith"]
        DB[("PostgreSQL · journals, encrypted connections, outbox")]
        Worker["Worker · Celery, outbox dispatch and sync"]
        Queue[("Redis · job broker")]
    end
    Browser -->|"HTTPS"| Web
    Web -->|"Versioned REST API"| API
    API -->|"Transactions and outbox writes"| DB
    Worker -->|"Relay scans outbox, sync commits data and cursor"| DB
    Worker -->|"Relay publishes connection IDs, consumers receive jobs"| Queue
    API -->|"HTTPS · token creation, exchange and connection lifecycle"| Plaid
    Plaid -->|"HTTPS · signed webhooks"| API
    Worker -->|"HTTPS · read-only sync"| Plaid
    API -->|"Exchange rate adapter"| FX
    API -->|"Redacted telemetry"| Obs
    Worker -->|"Redacted telemetry"| Obs
```

## Plaid Link and initial sync sequence

The API participant represents server-side use cases reached through the web application or the provider webhook endpoint. Access tokens are confined to authorized API and worker processes, encrypted storage, and TLS requests to Plaid. Queue messages carry connection IDs. Browser responses and logs omit access tokens. [Plaid integration specification](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=65670)

```mermaid
sequenceDiagram
    actor Browser as Owner browser
    box Paisa360 server boundary
        participant API as FastAPI
        participant DB as PostgreSQL
        participant Relay as Outbox relay
        participant Queue as Redis job broker
        participant Worker as Sync worker
    end
    participant Plaid as Plaid and Link
    Browser->>API: Request Link token using authenticated session
    API->>Plaid: Create short-lived Link token
    Plaid-->>API: Link token
    API-->>Browser: Link token
    Browser->>Plaid: Open Link and complete consent
    Plaid-->>Browser: Public token on success
    Browser->>API: Submit public token under same owner session
    API->>Plaid: Exchange public token over TLS
    Plaid-->>API: Item ID and access token
    API->>DB: Commit owner-scoped connection, encrypted token and outbox event
    API-->>Browser: Connection ID and sync status
    Relay->>DB: Read committed outbox event
    Relay->>Queue: Publish connection ID
    Queue->>Worker: Deliver sync job
    Worker->>DB: Load active owner-scoped connection
    loop Until final sync page
        Worker->>Plaid: Fetch transaction changes with server-side access token
        Plaid-->>Worker: Added, modified and removed transactions
    end
    Worker->>DB: Commit validated updates and cursor atomically
    Browser->>API: Read owner-scoped status and freshness
    API-->>Browser: Sync status and freshness
```

## Trust boundaries and failure behavior

| Boundary | Proposed control |
| --- | --- |
| Browser to API | Use TLS, secure session cookies, CSRF protection for cookie-authenticated writes, and server-derived owner scope for reads and mutations. |
| API and worker to storage | Use least-privilege identities, authenticated encryption for access tokens, and owner-scoped repository operations. Account for connection ownership and state when consuming queued jobs. |
| Application and Plaid | Verify webhook signatures before deduplicating and queuing work. Redact token-bearing request bodies. Back off on transient sync failures, retain the last committed cursor, and show stale freshness to the owner. |
| Statement upload to parser | Treat CSV/PDF uploads as untrusted. Enforce file and processing bounds and require preview and confirmation before creating ledger postings. |
| Application to observability | Restrict access to telemetry. Emit correlation IDs and operational status while excluding tokens, statement contents, and raw financial payloads. |
| CI and environment promotion | Use synthetic financial data in E0–E2, restrict deployment identities, and require E2 evidence and owner approval for E3. |

Database outages fail readiness. Duplicate events are safe to replay. Missing FX rates yield incomplete valuations. [Security specification](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=163893)

## Open review items

1. Decide how browser requests reach FastAPI and where the application applies session and CSRF checks. Confirm the Next.js configuration approach for immutable promotion.
2. Define outbox relay ownership, retry limits, and the expected recovery behavior if token exchange succeeds but connection persistence fails.
3. Agree how disconnect blocks queued sync and how records are retained after provider revocation.
4. Carry forward the FX rate source and workload assumptions from the requirements review. Record any changes to priorities or scope on PFA1-16.

## Verification and owner acceptance

`TC-SEC-001` uses two synthetic owners. Verify that the resource owner can access an account or connection. Verify that the other owner receives a denial when reading or mutating the same resource, sees zero protected data, and causes zero persisted changes. Include collection queries to verify that another owner's records are absent. Runtime execution and CI evidence are pending the ownership implementation. [QA catalog](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=557094) · [PFA1-49 ownership checks](https://yashwanth91007178.atlassian.net/browse/PFA1-49)

Attach the synthetic CI run to PFA1-17 with the test ID, revision, environment, fixture, expected and actual results, and artifact link. Record owner review for each ADR and link the requirements review before closing the ticket. E0 covers implementation, E1 integration, and E2 validation before any E3 approval.
