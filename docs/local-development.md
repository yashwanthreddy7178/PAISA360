# Paisa360 local development

Use the pinned Node.js, npm, and Python versions from the [README](../README.md). For E0 services, start a Linux container engine with a Docker Compose version that supports `up --wait`. Enable Docker Desktop integration for your WSL distro if running the commands from WSL.

## Windows PowerShell

From the repository root:

```powershell
python scripts/dev.py setup
python scripts/dev.py dev
Invoke-RestMethod http://127.0.0.1:8000/health/live
(Invoke-WebRequest http://127.0.0.1:3000/).StatusCode
python scripts/dev.py stop
```

## WSL or Linux

Install GNU Make and the pinned runtimes inside WSL. Keep a separate checkout inside the Linux filesystem if you also work from native Windows. The two platforms use different virtual environments and native npm modules.

```bash
make setup
make dev
curl --fail http://127.0.0.1:8000/health/live
curl --fail --output /dev/null http://127.0.0.1:3000/
make stop
```

If the pinned interpreter is named `python3`, run `make PYTHON=python3 setup` and use that override for subsequent targets.

## Commands

PowerShell accepts the same target names through `python scripts/dev.py <target>`.

| Target | Behavior |
| --- | --- |
| `setup` | Install the locked npm and Python dependencies and install the API in editable mode into `.venv`. |
| `dev` | Start local PostgreSQL and Redis, apply migrations, and wait for the API and web health checks. |
| `stop` | Stop and remove the E0 containers and network. |
| `lint` | Run Ruff and ESLint plus the Ruff and Prettier formatting checks. |
| `typecheck` | Run mypy and strict TypeScript checks. |
| `test` | Run Python smoke tests with synthetic inputs and check that generated API types are current. |
| `migrate` | Apply Alembic migrations from the local virtual environment using `MIGRATION_DATABASE_URL`. |
| `seed` | Run the synthetic seed command in E0. The [fixture](../tests/fixtures/finance-seed.json) is available for tests. Database seeding requires migrations and the persistence module tracked in [PFA1-23](https://yashwanth91007178.atlassian.net/browse/PFA1-23). |
| `build` | Produce the Next.js production build and FastAPI wheel locally. |

A clean checkout needs only Docker Compose to run `docker compose up --build --wait`. The optional [.env.example](../.env.example) lists the supported overrides. Redis is private to the Compose network. PostgreSQL listens only on a Unix socket shared with the API and migration containers. Peer authentication maps the migration process to postgres and the API process to e0_api. Existing E0 volumes use the same socket configuration when Compose recreates the containers. The PostgreSQL volume survives ordinary stops. The synthetic runtime login is a member of `paisa360_api`, so the API reaches the tables through the same grants as a hosted environment. For a volume created before revision `0018_api_role`, run `GRANT paisa360_api TO e0_api;` once as `postgres` after migrating. Authenticated testing requires the separate owner configuration below.

Open the web app at `http://127.0.0.1:3000/`. The API listens on `http://127.0.0.1:8000/`. Both ports are published to loopback. Application source is mounted read-only and both development servers watch for changes. Keep real financial data and credentials out of E0.

Commands return a nonzero status on failure. For a failed startup, inspect `docker compose logs`, confirm ports 3000 and 8000 are free, and run `make stop` or its PowerShell equivalent before retrying.

## E1 integration

Run `python scripts/check_e1.py` from the repository root with Docker running. Each invocation creates a unique Compose project, a fresh PostgreSQL database, an isolated Redis broker and queue, and a synthetic Sandbox Item. E0 can stay running. E1 publishes no ports and needs no owner login, provider credentials or hosted services.

The check runs Alembic, calls the FastAPI token exchange with a synthetic owner and provider, reads the committed initial-sync job, and sends its ID through Redis to a Celery worker. The worker uses the account import handler and receives the same job a second time. The check requires one imported account, a succeeded job and exactly one processing attempt. The Celery worker uses a separate Python environment because its dependency pins differ from the API. The runner removes its project containers, network and volumes on exit.

The **E1 integration (TC-ENV-002)** Actions workflow supports manual runs with the database and contract suites, and runs the integration check for relevant pull requests. Each run retains its log. An optional self-hosted Linux runner with Docker can execute the same command. E1 uses disposable synthetic data on either runner.

## Production API image

E2 and E3 run FastAPI from [api.Dockerfile](../infrastructure/docker/api.Dockerfile). The `web` target serves the API and the `release` target applies Alembic migrations. Both share the same installed layers. [PFA1-98](https://yashwanth91007178.atlassian.net/browse/PFA1-98)

```powershell
docker build -f infrastructure/docker/api.Dockerfile --target web -t paisa360-api .
docker build -f infrastructure/docker/api.Dockerfile --target release -t paisa360-api-release .
```

- The build installs the hash-locked runtime dependencies and the API wheel. The base image is pinned by digest. Update that digest together with the Python runtime pin.
- The `web` target listens on `$PORT` on all interfaces, defaulting to 8000. It runs as UID 10001, needs no writable filesystem, and stops cleanly within 25 seconds of SIGTERM. Uvicorn reads `WEB_CONCURRENCY` for the worker count and `FORWARDED_ALLOW_IPS` for trusted proxy addresses.
- E2 and E3 run the `web` target on AWS Lambda. The image includes the Lambda Web Adapter (pinned by digest), which forwards requests to the same port and waits for `/health/live`. The adapter does nothing outside Lambda.
- The image includes Supabase's public root CA at `/app/certs/supabase-root-2021-ca.crt` for `sslmode=verify-full` connections.
- The `release` target runs `alembic upgrade head` with `MIGRATION_DATABASE_URL` and exits. The advisory lock in the migration environment serializes concurrent runs. The web command also removes `MIGRATION_DATABASE_URL` before starting the server, for platforms that share one environment between processes.

Run `python scripts/check_api_image.py` with Docker running. It builds both targets, migrates a disposable PostgreSQL database twice with the release image under an arbitrary UID, and starts the web image with `APP_ENV=e2`, a non-default `PORT` and a read-only filesystem. A probe in the web container's network namespace checks readiness, an unknown session (401) and sign-out (204) through the documented runtime grants. The check also confirms the following:

- the server listens on all interfaces
- the image runs as a non-root user
- the server process does not hold the migration credential
- SIGTERM exits cleanly
- the Lambda adapter and CA are present

Credentials are generated for each run. The runner removes its containers, network and images on exit, or keeps the web image with `--keep-image`. Deployment to E2 is described in [Hosted environments](hosted-environments.md).

### Reproducible builds

Run `python scripts/check_reproducible_image.py` on a clean checkout. It builds the `web` target twice without the build cache and compares the two images: every file's path, type, permissions, owner and SHA-256, and the configuration that controls how the image runs. It fails on any difference and lists the paths that differ.

The check ignores file times. Docker records when each layer was built, so two builds never have the same image ID. The base images are pinned by digest and every dependency by hash, so a build at the same commit installs the same files whenever it runs. The image that the workflow scans therefore has the same contents as the image that Deploy E2 builds from that commit.

### SBOM and security scan

[scan_api_image.py](../scripts/scan_api_image.py) scans an image with [Trivy](https://github.com/aquasecurity/trivy). It writes a CycloneDX SBOM of the Debian and Python packages and a report of vulnerabilities and secrets. It fails if the image contains any secret, or a critical vulnerability that has a fix. The job summary counts the findings by severity, without details.

The scan runs in two places:

- The **API image (PFA1-98)** workflow runs it on pull requests that change the API or the image, after the reproducible-build check and `check_api_image.py`, so problems show up before merge.
- Every deploy scans the exact digest it is about to deploy, before migrations. A failed scan stops the deploy before the database or Lambda changes. This also covers E3 promotions of an older digest, because vulnerabilities are published after an image is built.

Both keep the SBOM, the full report and the logs as the run's artifacts.

CI installs Trivy with the [setup-trivy](../.github/actions/setup-trivy/action.yml) action, from an immutable release checked against a pinned SHA-256. Trivy's own release channels were compromised in March 2026 ([GHSA-69fq-xp46-6x23](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23)), so CI never installs `latest`. Update `TRIVY_VERSION` and `TRIVY_SHA256` in that action together.

The vulnerability gate covers only critical findings for now. The base image has high-severity Debian findings that a base image refresh will fix. [PFA1-97](https://yashwanth91007178.atlassian.net/browse/PFA1-97) raises the gate to high severity after that refresh.

## Hosted owner sessions

For E2 staging, set `APP_ENV=e2`, the staging `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `PAISA360_OWNER_ID`, and the TLS-verified runtime `DATABASE_URL`. Leave `PAISA360_SESSION_DB` unset. E3 uses the same storage mechanism with its own configuration. When switching an existing host from SQLite, sign in again to create a PostgreSQL session.

Apply the Alembic migrations using migration credentials. Keep `paisa360_auth` private. Revision `0018_api_role` creates the `paisa360_api` role, which holds the API's table privileges and row-level security policies. As the migration owner, grant it once for each environment to the API's login role. Substitute that role for `paisa360_runtime` below. Use a role distinct from the migration owner and the Supabase API roles.

```sql
GRANT paisa360_api TO paisa360_runtime;
```

The owner must exist in the staging project's Supabase Auth user table. Sign-in, rotation and sign-out use the runtime connection and take effect on every instance. The database validation workflow exercises those routes against a disposable database with a restricted role and a synthetic provider response.

## Database migrations

Paisa360 uses Supabase PostgreSQL and Supabase Auth. Ensure the target has Supabase Auth's `auth.users` table and the standard `anon`, `authenticated` and `service_role` roles. Set `MIGRATION_DATABASE_URL` privately for Alembic. For hosted Supabase, use the project's direct connection or its session pooler for IPv4-only hosts and verify TLS using the project's CA. Alembic holds a PostgreSQL advisory lock for the migration transaction and records the revision in the private `paisa360_migrations` schema. [Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres)

After the local setup, run `python scripts/dev.py migrate` from the repository root. To check the recorded revision or inspect the SQL for a clean target:

```powershell
.venv/Scripts/python.exe -m alembic -c apps/api/alembic.ini current
.venv/Scripts/python.exe -m alembic -c apps/api/alembic.ini upgrade head --sql
```

Set `DATABASE_URL` to enable the SQLAlchemy unit of work and database readiness probe in the default FastAPI startup. Keep migration credentials and runtime credentials separate. Grant `paisa360_api` to the runtime role, as described in [Hosted owner sessions](#hosted-owner-sessions), before using the repositories in a hosted environment. The SQLAlchemy mappings describe columns and types, and the Alembic revisions own DDL, grants and constraints.

Native Windows processes that use async psycopg need an asyncio selector event loop. The migration check selects it explicitly.

Run `python scripts/check_migrations.py` from the activated venv with `MIGRATION_DATABASE_URL` pointing to a disposable, empty PostgreSQL cluster and a database named `paisa360_migration_test`. The check installs a minimal Auth fixture, verifies the ORM projections against the migrated tables, checks an upgrade rerun with a persisted synthetic account, and executes the ownership and provider constraint tests. [Migration CI](../.github/workflows/database-migrations.yml) uploads the log as `database-migrations-<sha>`.

For the complete suite, start Docker and run `python scripts/check_database.py` from the activated venv. Testcontainers creates two disposable PostgreSQL 17 databases with synthetic fixtures. One exercises a direct upgrade from an empty application schema. The other upgrades populated earlier revisions, checks invalid owner references and duplicate provider IDs, and confirms that two overlapping inserts leave exactly one committed row. Both databases confirm that `paisa360_api` has privileges and a policy on every application table. The session, repository, ledger, reconciliation, balance and finance checks then connect as a runtime role whose only privileges come from `paisa360_api`, as in a hosted environment. CI runs this same command and uploads the evidence log. [PFA1-46](https://yashwanth91007178.atlassian.net/browse/PFA1-46)

On the same test database, run `python scripts/check_repositories.py` for TC-BE-002 and TC-BE-005. The check uses synthetic identities through FastAPI and verifies owner-scoped reads, cross-owner update rejection, and shared account, journal and outbox rollback. The migration workflow runs both checks. [PFA1-42](https://yashwanth91007178.atlassian.net/browse/PFA1-42)

Then run `python scripts/check_ledger.py` for TC-LED-001 through TC-LED-004. The migration workflow also runs this check. Ledger operations stage writes in the caller's unit of work. Positive postings are debits and negative postings are credits. Each currency balances independently, and posting amounts must fit `NUMERIC(24,8)` exactly. Card settlement debits the liability and credits the cash asset. FX transfers post against a clearing account in each currency, retain the historical quote, and round the received amount to two decimal places using half-even rounding.

### Financial workspace

After applying the Alembic head to a local database, sign in. Each part of the financial workspace has its own page: transactions, categories, merchant rules and splits on [Transactions](#transactions); payroll and receipts on Income; budget targets on Budgets; and recurring-expense suggestions on Bills. Balances, manual accounts and reports are on the Overview, Accounts and Reports pages. The former Financial workspace page is gone: `/finance` redirects permanently (308) to `/overview`, and `/finance/export` to `/reports/export` with its query. Server code reads the API through `src/lib/finance-api.ts` (`readFinance` and `financeRequest`).

- Manual accounts support USD and INR. Opening balances post against opening equity and retain their original date and value. An archived account keeps its balance and history and rejects new manual activity until restored.
- Merchant rules match a case-folded label with normalized whitespace. The highest priority and latest effective start win, with the rule ID breaking ties. Explicit overrides survive later syncs. Split replacements validate category ownership, transaction direction, and the exact Decimal sum before replacing any allocations.
- Expected payroll is tracked by expected date. The receipt posts net pay once on its received date. Invalid deduction arithmetic or an archived deposit account rejects the write.
- Budget months use inclusive starts and exclusive ends. Rollover carries positive unused funds from the immediately preceding configured month when enabled on the receiving target. Transfers and card settlements contribute zero expense. Refunds reduce expense.
- Recurring suggestions use the last three eligible charges for a merchant and account. Intervals must be 6–95 days and agree within four days. Amounts may vary by up to 5% of the smallest charge or 0.50 in the original currency, whichever is greater. A reviewed suggestion tracks an estimated next date, and repeating the decision updates the same record.
- Financial reports use UTC dates and an exclusive end date. Cash-flow conversion uses the latest direct historical FX quote effective by the transaction date. Net worth values each account as of the reporting cutoff date. Missing rates or unclassified linked accounts make the consolidated valuation incomplete. Original amounts, source, freshness, and any rates used remain available in report data and CSV. Existing linked balances gain classification when the account data is refreshed.
- Invalid requests return a sanitized 422, missing or inaccessible records return 404, and conflicts return 409. Mutations commit before the API returns success. A failed mutation rolls back its changes.

`python scripts/check_database.py` runs `check_finance_features.py` with the other PostgreSQL checks. The database-validation workflow uploads the suite log as its migration evidence artifact.

Correction writes append a full offset of the original postings and can append a linked replacement in the same transaction. The repository exposes append and read operations for journals. Corrections retain the original and add audit records for the owner acting on the journal. [PFA1-43](https://yashwanth91007178.atlassian.net/browse/PFA1-43)

Run `python scripts/check_reconciliation.py` after the repository check to verify provider replay, pending-to-posted matching, transfers and refunds. Import adapters normalize provider amounts to signed cash flow, where outflow is negative. A stable provider ID is scoped to the owner's account. Import calls use `reconcile_observations` through the shared unit of work and serialize per owner so retries and concurrent syncs produce one canonical transaction.

Pending and posted observations can share a canonical transaction. Reciprocal, equal-and-opposite same-currency transfer legs become one transfer, which spending queries exclude by kind. Linked refunds reduce the original expense and inherit its category. Missing or inconsistent references are persisted with a review reason. A conflicting replay or removal preserves an existing canonical record for review. The reconciliation service prepares canonical transactions for downstream ledger posting and reporting. [PFA1-44](https://yashwanth91007178.atlassian.net/browse/PFA1-44)

Run `python scripts/check_balances.py` after the repository check. Balance reports preserve original currency, source, effective time, observation time and the optional historical FX quote. An exact replay returns the existing snapshot. A report observed at a different time preserves both versions. Historical reads select the latest effective report that was already observed at the requested time.

Balance freshness uses the effective timestamp and the caller's maximum age. A stale snapshot retains its amount and timestamps. An account with no snapshot returns `missing` and a null amount. A missing quote returns a null converted amount and retains the original currency and amount. Revision `0003_balance_snapshots` labels earlier rows `legacy` to represent unknown provenance. [PFA1-45](https://yashwanth91007178.atlassian.net/browse/PFA1-45)

Revision `0001_core_schema` is the first released migration candidate. For later releases, rehearse upgrades from the previously released revision with representative synthetic data. Prefer a forward-fix revision for production defects. Take a backup before production migration and rehearse restore into an isolated database. The baseline intentionally has no downgrade because reversing it would remove financial records.

## API foundation

The API validates configuration when the FastAPI app factory runs. Native development and Compose use `APP_ENV=e0`, `PLAID_ENV=sandbox`, and `ENABLE_PLAID_LIVE=false` by default. Invalid values stop startup. In E0–E2, either `PLAID_ENV=production` or `ENABLE_PLAID_LIVE=true` stops startup. E3 requires those two live settings to be enabled together when using the production provider.

Start the installed API with `python -m uvicorn paisa360_api.main:app`. Use `/health/live` for process probes, `/api/v1/health/live` to verify the versioned router, `/openapi.json` for the schema, and `/docs` for interactive documentation. API errors use `application/problem+json` with a stable `code` and a generated `correlationId` that matches the `X-Correlation-ID` response header.

Run `python -m unittest discover -s tests -v` with the API wheel installed. TC-ENV-001 exercises rejected live configuration in E0–E2. TC-BE-006 compares the liveness operations with the shared contract and verifies that E0 serves OpenAPI. The [monorepo smoke workflow](../.github/workflows/monorepo-smoke.yml) uploads the installed-wheel test log as `api-foundation-<sha>`. [PFA1-32](https://yashwanth91007178.atlassian.net/browse/PFA1-32)

### Health and metrics

`/health/live` and `/api/v1/health/live` probe the API process independently of downstream services. Compose uses database readiness after E0 migrations finish. Use `/health/ready` for traffic routing after wiring `ApiDependencies.check_database` to a nonblocking database probe such as a pooled `SELECT 1`. Readiness returns 503 when the check is absent, fails, or exceeds one second. The response omits dependency details.

`/metrics` requires `Authorization: Bearer <token>`. Configure `METRICS_TOKEN` in the API's secret environment with a randomly generated 32–128 character URL-safe token. Requests receive 401 when the token is unset or invalid. An authorized scrape returns a process gauge and uses `Cache-Control: no-store`.

TC-ENV-005 covers readiness with a synthetic SQLite probe and verifies metrics access. The smoke workflow also checks the default E0 responses. [PFA1-39](https://yashwanth91007178.atlassian.net/browse/PFA1-39)

### Request validation and access errors

Use `paisa360_api.api_types.Money` for money payloads. The amount must be a plain decimal string, and the currency must be USD or INR. The request model rejects extra fields and preserves trailing zeros. Convert to `Decimal` in the application when calculating with the amount.

Declare `AuthenticatedOwner` on protected handlers and pass its owner ID to repository lookups. The app factory accepts a verified session resolver via `ApiDependencies.resolve_owner`. Missing or unverified sessions receive 401. Return 404 for a resource absent from the authenticated owner's scope. A client-provided owner ID cannot establish identity. Session verification and CSRF protection are tracked in the identity work.

Use `problem_responses(401, 404, 422)` or the statuses applicable to the operation to document the same problem media type FastAPI returns. Validation failures use 422 and `REQUEST_VALIDATION_FAILED`. Error bodies omit raw input and exception details. The correlation ID in the body matches `X-Correlation-ID`.

PFA1-35 checks validated writes and cross-owner denial with synthetic routes and sessions. Full TC-BE-001 and TC-BE-002 coverage depends on the identity and business endpoints. The [monorepo smoke workflow](../.github/workflows/monorepo-smoke.yml) uploads the installed-wheel test results. [PFA1-35](https://yashwanth91007178.atlassian.net/browse/PFA1-35)

### Account pagination

Use `AccountPageQuery` for account list query parameters. It accepts a page size from 1 to 100 (default 25), sort `id` or `-id`, and an optional USD or INR filter. Pass the authenticated owner separately to `list_accounts`. The repository filters by owner and currency before sorting by ID and fetching up to one extra row to determine whether another page exists. The next page starts strictly after the last returned ID in the requested order.

Treat `next_cursor` as opaque. The server signs the cursor with a deployment-supplied key of at least 32 bytes, shared by API replicas. Reuse a cursor with the same owner, sort, and filter. Restart pagination after changing sort or filter or rotating the key. Map `InvalidAccountCursor` to a sanitized 400. Query parameter validation errors return 422.

TC-BE-004 and the pagination portion of TC-BE-002 run against a synthetic SQLite query through the repository port. The production account route and persistence adapter can use this contract when introduced. The [monorepo smoke workflow](../.github/workflows/monorepo-smoke.yml) uploads the installed-wheel test results. [PFA1-36](https://yashwanth91007178.atlassian.net/browse/PFA1-36)

### Background jobs

Stage an outbox job through `UnitOfWork.outbox.enqueue()` in the same transaction as the business change. Give repeat submissions the same job ID. A relay leases due rows before publishing only their IDs. If publishing fails or a delivery disappears, the five-minute lease expires and the row can be published again.

The worker locks the job row and runs the handler inside a savepoint. Successful writes and the succeeded status commit together. A failed handler rolls back its writes and records a sanitized failure code. Failed executions retry after 30, 60, and 120 seconds. The fourth failure moves the job to `dead_letter`. An operator can inspect the durable row and call `JobProcessor.recover()` after resolving the failure. Recovery keeps the original ID and resets the retry count.

The Celery adapter registers the worker task and serializes job IDs as JSON. Configure JSON-only broker acceptance when the Redis-backed Celery app is provisioned. Deployment also needs the PostgreSQL outbox migration, the transaction adapter, and a scheduled relay. The SQLite and mock-Celery tests verify the processing contract in E0. The smoke workflow uploads their log for TC-BE-003 and TC-BE-005. [PFA1-38](https://yashwanth91007178.atlassian.net/browse/PFA1-38)

## Frontend foundation

The web app uses the Next.js App Router with strict TypeScript. Tailwind CSS is loaded by the root layout through PostCSS, and the layout wraps browser components in TanStack Query's `QueryClientProvider`. Server rendering creates a fresh query client each time. The browser reuses one for the lifetime of the page.

For frontend-only development, run `npm run dev --workspace @paisa360/web`. The placeholder home page starts without API configuration. When configuring a browser API origin, set `NEXT_PUBLIC_API_ORIGIN` in `apps/web/.env.local` for native development or in the build environment for deployment. Use a canonical HTTP(S) origin such as `http://127.0.0.1:8000`. Next.js validates it at startup and build. `NEXT_PUBLIC_*` values are public and can be embedded at build time. Keep credentials and other secrets in the API's server environment.

To reproduce the PFA1-24 foundation checks from PowerShell:

```powershell
$env:PAISA360_SERVER_CANARY = 'paisa360-synthetic-server-only-pfa1-24'
npm run check:web
npm run build
node --test tests/web/frontend-foundation.test.mjs
Remove-Item Env:PAISA360_SERVER_CANARY
```

The [monorepo smoke workflow](../.github/workflows/monorepo-smoke.yml) uploads the foundation test results and records the E0 dev startup and HTTP checks in its logs. The foundation test verifies environment validation, generated Tailwind CSS, and the absence of the synthetic canary from browser assets and prerendered output. The QA catalog defines TC-FE-004 as session expiry, which needs a session implementation before it can be exercised. [PFA1-24](https://yashwanth91007178.atlassian.net/browse/PFA1-24) · [QA catalog](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=557094)

## Workspace shell

The [Paisa360 design](https://www.figma.com/design/GubUPr4gzB1TNqU6RFzFZ8/Paisa360-%7C-Product-Design-%E2%80%94-Web---Mobile?node-id=1-26) provides the desktop sidebar, green light theme, and mobile Home, Accounts, Activity, and More navigation. Open `/signin` to start. The Documents link opens `/imports`. Routes awaiting feature implementation show their page headings.

## Private owner sign-in

Use a dedicated Supabase Auth project for each environment. Enable the email provider, disable public sign-ups and anonymous sign-in, and keep other identity providers disabled. An authorized Supabase administrator provisions the initial confirmed owner once through Authentication → Users or the Admin API. Set the application's owner ID to that user's Supabase UUID. Use a synthetic account in E0. This workflow uses [Supabase password authentication](https://supabase.com/docs/guides/auth/passwords) and [administrative user creation](https://supabase.com/docs/reference/javascript/auth-admin-createuser).

Fill in these values in the Git-ignored root `.env` file or set them in the FastAPI runtime environment:

| Variable | Value |
| --- | --- |
| `SUPABASE_URL` | Project HTTPS origin |
| `SUPABASE_PUBLISHABLE_KEY` | Project publishable key |
| `PAISA360_OWNER_ID` | Provisioned owner's Supabase user UUID |
| `PAISA360_SESSION_DB` | Absolute path in a private, writable directory outside version control |

For native Windows development, run these commands from the repository root after filling in `.env`. Create the parent directory for your session file before starting FastAPI.

```powershell
Get-Content .env | ForEach-Object {
    if ($_ -match '^\s*(SUPABASE_URL|SUPABASE_PUBLISHABLE_KEY|PAISA360_OWNER_ID|PAISA360_SESSION_DB)=(.*)$') {
        [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2].Trim().Trim('"', "'"), 'Process')
    }
}
& .venv/Scripts/python.exe -m uvicorn paisa360_api.main:app --app-dir apps/api/src --reload
```

Supabase verifies the email and password and returns the account UUID. FastAPI compares that UUID to `PAISA360_OWNER_ID` to grant access to the designated owner. Enter the account password at sign-in and keep it out of the environment file.

Local sign-in accepts `localhost`, `127.0.0.1`, or `[::1]` on the port serving Next.js. Set `PAISA360_WEB_ORIGIN` in the Next.js server environment to the exact public origin for deployments or when using a custom hostname. Set `PAISA360_API_ORIGIN` when FastAPI is reached at a different origin. Use HTTPS for deployed browser traffic and keep the internal authentication endpoint on a trusted network. Compose reads SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and PAISA360_OWNER_ID from the root .env for owner sign-in. It stores application sessions in the e0-sessions Docker volume. After changing owner settings, run `docker compose up -d --wait api`. With all three settings absent, the keyless smoke stack still starts.

The API exchanges credentials with Supabase and uses its password rate limits. The application discards Supabase tokens and issues a 30-minute session in an HttpOnly cookie. E0 stores session hashes in a persistent SQLite file. E2 and E3 store session hashes in PostgreSQL so every API instance sees the same expiry and revocation state. Sign out in Settings to revoke that application session. Supabase-side account disablement needs separate application-session revocation because Paisa360 sessions are independent of the provider session. MFA enrollment and challenge are outside the current password-only flow.

Run `python -m unittest discover -s tests -p test_owner_auth.py` for synthetic credential, owner, expiry, and revocation checks. For a configured environment, verify valid and invalid sign-in, direct access to `/overview` in a signed-out browser, rejection of a cross-origin sign-in POST, and loss of access after sign-out. Check the cookie flags over HTTPS.

### Financial database and export

Set `DATABASE_URL` in the FastAPI process for financial records. In E0 the SQLite file holds only application sessions. The PostgreSQL schema references Supabase Auth users, so use the database associated with the configured Auth project. Run Alembic during setup using a privileged `MIGRATION_DATABASE_URL` and keep that value out of the running web process. For native Windows, use Uvicorn's reload mode as above so psycopg can use a selector event loop.

```powershell
$env:PYTHONPATH = "apps/api/src"
& .venv/Scripts/python.exe -m alembic -c apps/api/alembic.ini upgrade head
```

After provisioning the Supabase owner, register the same UUID in `paisa360.users` as an authorized database administrator. This links financial ownership to the verified auth identity.

```sql
INSERT INTO paisa360.users (id) VALUES ('<supabase-owner-uuid>') ON CONFLICT DO NOTHING;
```

In **Settings → Security and privacy**, choose **Download CSV** or **Download JSON**. The export uses a consistent PostgreSQL snapshot and includes owner-scoped financial records, source references, and timestamps. Monetary amounts preserve decimal precision. CSV groups rows by `record_type`, and JSON groups them into named collections.

Set `PAISA360_TEST_DATABASE_URL` to a migrated, disposable PostgreSQL database to run `python -m unittest discover -s tests -p test_financial_access.py`. The test inserts two synthetic owners and checks read, write, import, and export isolation. The disposable database needs the Supabase Auth stub roles and `auth.users(id uuid)` table if it runs outside Supabase.

After `npm run build`, run `node --test tests/web/workspace-shell.test.mjs` to verify navigation destinations, current-page semantics, the skip link, and the mobile disclosure markup. The smoke workflow uploads these results for [PFA1-25](https://yashwanth91007178.atlassian.net/browse/PFA1-25). For TC-FE-001, also check keyboard navigation at desktop and mobile widths. Tab to the skip link and activate it to focus the main content. On mobile, open More with Enter, use Tab to reach its links, and use Escape to close it and return focus to More.

## Shared UI components

Browser components in `apps/web/src/components/ui` use the workspace palette. Use `TextField` for labeled native inputs with optional hints and errors. For money entry, use `inputMode="decimal"` and keep the value as text. Use `Button` with `type="submit"` for a form submission. `DataTable` takes a caption, column definitions, and stable row keys. Keep table actions as native links or buttons. Use the loading, error, and empty states from `feedback.tsx` and supply a recovery action when applicable.

`Money` takes an API decimal string and its original USD or INR currency, preserves the supplied precision, and shows “Unavailable” for missing or invalid values. A real zero is displayed with its currency. Keep validation and financial calculations in the API.

Run `node --test tests/web/ui-primitives.test.mjs` for the component checks. The smoke workflow uploads their results for [PFA1-26](https://yashwanth91007178.atlassian.net/browse/PFA1-26). For keyboard verification, tab through the field, action, and table scroll region and confirm each focus outline is visible.

## Dashboard preview

Open `/` or `/overview` for the dashboard. It renders on the server from `GET /api/v1/dashboard`, in USD or INR; switch with the currency links, which keep the choice in the URL (`?currency=INR`). It shows:

- net worth, total assets and total liabilities today, and this month's savings (income minus spending). When net worth is incomplete, because an account has no balance, no exchange rate or no asset or liability type, the page says so and names those accounts.
- monthly net cash flow for the last 12 months from `GET /api/v1/transactions/summary`, for accounts in the reporting currency. Other currencies' activity isn't converted, and the chart says when it is left out. **View monthly cash flow values** opens the chart's data table.
- each country's accounts in their own currency, assets minus liabilities
- the five most recent transactions, and recurring payments due in the next 30 days

Amounts are added and subtracted as exact decimals, never as floating-point numbers. A new owner sees how to connect a bank instead of zeros, and an unavailable API shows an error without signing out.

After `npm run build`, run `node --test tests/web/dashboard.test.mjs` to check both dashboard URLs, currency and unavailable-balance display, and the chart's text equivalent. The smoke workflow uploads the results for [PFA1-27](https://yashwanth91007178.atlassian.net/browse/PFA1-27).

## Accounts preview

`/accounts` lists the owner's active accounts from `GET /api/v1/accounts`, grouped by country. Linked accounts show their institution, connection status and balance date, and a **Reconnect** link when the connection needs repair or is disconnected. Manual accounts can be added, renamed and archived; the page saves through the manual-account API and reloads its data in the same response. A failed save keeps the dialog open with what you typed, and an unavailable API shows an error without signing you out. Use fictional names and balances. **Connect account** opens `/accounts/connect`. With the Sandbox backend configured, choose **Continue with Plaid** and select a test institution. A successful exchange saves the connection and queues import. Cancelling Link returns to the connection screen.

Use a desktop browser and a Sandbox institution such as First Platypus Bank to test the complete flow. The browser holds Link and public tokens in memory for the current attempt. OAuth redirects that replace the page require a resume flow.

### Plaid Sandbox fixture

The default test suite exercises the mock adapter and the Sandbox SDK request with synthetic data. To verify the fixture against Plaid, obtain Sandbox credentials from the [Plaid Dashboard](https://dashboard.plaid.com/) and set `PLAID_CLIENT_ID` and `PLAID_SECRET` in the API test process environment. Keep both values out of version control and browser environment variables. Leave `PLAID_ENV=sandbox` and `ENABLE_PLAID_LIVE=false`.

After installing the API wheel, run this from the repository root in PowerShell.

```powershell
$env:RUN_PLAID_SANDBOX_TEST = "true"
try {
    & .venv/Scripts/python.exe -m unittest discover -s tests -p test_plaid_sandbox.py -v
} finally {
    Remove-Item Env:RUN_PLAID_SANDBOX_TEST
}
```

With the opt-in enabled, the SDK requests a public token for the synthetic First Platypus Bank and the Transactions product. The test keeps the token in memory. A missing or malformed credential pair fails configuration validation. A provider rejection returns a generic fixture error. Check that the supplied credentials are from Sandbox and that the test process can reach `sandbox.plaid.com`.

### Plaid Link token API

For `POST /api/v1/plaid/link-token`, supply a valid Paisa360 owner session as an `Authorization: Bearer` header. The API derives the Plaid user ID from that session. Configure the Sandbox credential pair and both callback values in the API process environment.

- `PLAID_REDIRECT_URI` is the exact callback registered in the [Plaid Dashboard](https://dashboard.plaid.com/team/api). Sandbox allows an HTTP redirect on `localhost`.
- `PLAID_WEBHOOK_URL` is the reachable HTTPS URL for `POST /api/v1/plaid/webhook` on your Sandbox API.

The response contains `link_token` and `expiration` with `Cache-Control: no-store`. An unauthenticated request returns 401, an unavailable integration returns 503, and a provider failure returns 502. If Plaid rejects the request, check that the redirect exactly matches the dashboard registration and that the credentials belong to Sandbox.

### Plaid access-token encryption and rotation

Provide the key ring through backend secret configuration. Set `PLAID_TOKEN_KEYS` to a JSON object mapping key IDs to independently generated 32-byte keys encoded as padded Base64, and set `PLAID_TOKEN_ACTIVE_KEY` to the ID used for new writes. Use distinct keys in each environment. Store key material outside PostgreSQL and version control.

For rotation, first deploy the key ring containing both keys to every process that reads credentials. Then activate the new key for all writers. With the same key ring and a backend `DATABASE_URL`, run the following command for each active Plaid connection that uses the prior key.

```powershell
& .venv/Scripts/python.exe -m paisa360_api.modules.plaid.credentials --owner <owner-uuid> --connection <connection-uuid>
```

The command authenticates the existing record and updates it in one transaction. It prints only the outcome and can be rerun safely. A missing key or invalid ciphertext leaves the row untouched. Confirm all required credentials use the new key before retiring the old key, and retain keys needed to recover backups according to your retention policy.

### Plaid public-token exchange

With the Sandbox Link settings, encryption key ring, and migrated PostgreSQL database configured, submit the Link success token to `POST /api/v1/plaid/exchange-public-token` as `{"public_token":"…"}` using the authenticated owner session. The response contains only `connection_id`. The database commits the encrypted credential and the initial-sync outbox entry together.

If a response is lost, retry with the same public token while it is still in memory. A committed exchange returns the same connection ID. If Plaid consumed the one-time token before the database could commit, reopen Link and exchange its new public token. A 503 also occurs when database or encryption configuration is unavailable. A conflicting or disconnected connection returns 409.

### Import Plaid accounts and balances

From the repository root, run the one-shot worker with the same Sandbox credentials, encryption key ring, and backend `DATABASE_URL` used for exchange.

```powershell
& .venv/Scripts/python.exe -m paisa360_api.modules.plaid.initial_sync --limit 20
```

In E2 and E3, a scheduled Lambda function runs the same work every minute. See [hosted environments](hosted-environments.md#add-the-plaid-worker-to-an-existing-environment).

The worker processes due account-import jobs using `/accounts/get`. It imports accounts with supported ISO currencies and preserves a reported zero. An unavailable current balance stays missing. If Plaid omits the balance update time, Paisa360 records the fetch time and marks the balance stale. Failed jobs retry on later worker runs and are marked dead-letter after four attempts. The same command consumes initial transaction sync and verified webhook jobs.

### List accounts

`GET /api/v1/accounts` lists the owner's manual and linked accounts by ID. Each account has:

- `source`: `manual`, `plaid`, or `other` for accounts created by neither path
- `kind`: `asset` or `liability`, or null when Plaid reports another type
- for linked accounts, the `institution`, the `connection_id` and the `connection_status`: `connected`, `repair_required` or `disconnected`, as in the Plaid connections list
- `balance`: the latest balance with its `source`, report times and `status`

A manual account's balance is its ledger total today, so it has no report times. A linked account's balance is its latest report. It is `stale` when Plaid served a cached value or the report is older than two days, and `missing` when nothing has been reported. Archived accounts are left out unless you pass `include_archived=true`. Page with `limit` (1–100, default 25) and `after`, the last ID of the previous page.

`GET /api/v1/accounts/{account_id}` returns one account, archived or not. `PATCH /api/v1/accounts/{account_id}` with `{"name": "…"}` renames it and returns it. A manual account's ledger name changes with it. Another owner's account returns 404. Run `python scripts/check_account_list.py` against a migrated disposable database, as `check_database.py` does, to verify these rules.

### List and summarize transactions

`GET /api/v1/transactions` returns transactions newest first, ordered by effective date and then ID. Page with `limit` (1–100, default 25) and `after`, the last ID of the previous page. A cursor that isn't one of the owner's transactions returns 422. Optional filters combine:

- `month`, such as `2026-11`, or `start` and `end`, both inclusive dates. A month can't be combined with `start` or `end`.
- `account_id`: activity on the account, including transfers into it.
- `category_id`: a split transaction matches when one of its splits is in the category, and an unsplit transaction matches its own category. This is how budgets and reports count activity, so a split replaces the transaction's original category.

`GET /api/v1/transactions/summary` takes the same filters and returns income, spending and the number of transactions for each month and currency, oldest month first. Totals stay in their own currency, so no exchange rate is needed. Transfers are left out. Split transactions count by allocation, so with a category filter only the matching splits are added. Another owner's account or category IDs return no data. Run `python scripts/check_transaction_filters.py` against a migrated disposable database to verify these rules.

### Sync Plaid transactions

After account import, run Transactions Sync for the owner and connection UUIDs with the same Sandbox and database configuration.

```powershell
& .venv/Scripts/python.exe -m paisa360_api.modules.plaid.transaction_sync --owner <owner-uuid> --connection <connection-uuid>
```

The command loads all pages before writing and commits provider observations and the connection cursor together. If Plaid reports a pagination mutation, the next attempt starts from the original cursor. If a write fails, rerun the command to use the last committed cursor. Corrections to already reconciled entries are recorded for review so existing financial records are preserved.

### Receive Plaid sync notifications

The webhook endpoint verifies Plaid’s ES256 signature, its five-minute issuance window, and the SHA-256 digest of the raw request body. It schedules transaction sync for a verified `SYNC_UPDATES_AVAILABLE` event on an active Sandbox Item. Repeated deliveries with the same signed timestamp and body produce one job. A fresh notification can schedule additional work. Webhook bodies and verification headers are kept out of job payloads and application logs.

Run the one-shot import worker to drain the queue. Recurring execution requires a scheduler in the target environment.

### Repair or disconnect a Plaid connection

Open **Plaid connections** on `/accounts/connect` to see the connection status and any consent expiry reported by Plaid. **Repair** opens Link in update mode. Paisa360 checks the Item with Plaid when Link finishes and queues transaction sync after a successful repair. To simulate repair in Sandbox, use Plaid’s [Sandbox reset-login endpoint](https://plaid.com/docs/api/sandbox/#sandboxitemreset_login).

**Disconnect** revokes access through Plaid before removing the stored credential and ending local active consent. The connection record, previously imported accounts, balance history, and transactions are retained. A failed revocation leaves the local connection available for retry. Subsequent sync jobs skip disconnected Items.

### Plaid Liabilities and Investments coverage

Public Plaid documentation reviewed on November 30, 2026. Provider coverage varies by institution, OAuth availability, subtype, and the products enabled for the team. Check the selected institution’s product listing and the team’s Dashboard entitlement before making any launch decision. Sandbox coverage is a source of synthetic fixtures. [Institution coverage and product filters](https://plaid.com/docs/api/institutions/)

| Product or case | Published support | Paisa360 availability |
| --- | --- | --- |
| Liabilities | US coverage and limited Canadian coverage. Supported account types include credit cards, certain closed-end loans and lines of credit. Plaid offers synthetic fixtures without additional Sandbox permissions. [Liabilities documentation](https://plaid.com/docs/liabilities/) | Import disabled. Track balances manually. An account balance alone does not supply loan terms or APR. |
| Investments | US and Canadian institutions with product availability that varies by institution. Some institutions, including Fidelity, have plan-specific access requirements. Plaid offers synthetic brokerage fixtures in Sandbox Studio. [Investments coverage and testing](https://plaid.com/docs/investments/#investments-institution-coverage) | Import disabled. Track brokerage balances manually. Holdings, securities, and investment transactions require a separate integration. |
| Unsupported institutions and accounts | India falls outside the published coverage for these products. An eligible country or institution does not guarantee support for a given product or account subtype. [Liabilities](https://plaid.com/docs/liabilities/) · [Investments](https://plaid.com/docs/investments/) | Manual balance tracking through `/accounts#add-manual-account`. |

Plaid’s published Trial includes both products and allows up to 10 Production Items per eligible team. Removing an Item does not restore a Trial slot. On a paid plan, both products use subscription pricing, and Investments Refresh has separate billing. Trial subscriptions can become chargeable on upgrade. Exact rates and remaining quota depend on the team. Review the team’s Dashboard and pricing agreement before enabling imports. Paisa360’s entitlements, remaining quota, institution access, and rates have not been confirmed. [Plaid trial and billing](https://plaid.com/docs/account/billing/)

`GET /api/v1/plaid/capabilities` reports availability to the authenticated owner. `ENABLE_PLAID_LIABILITIES` and `ENABLE_PLAID_INVESTMENTS` default to `false`. Setting either to `true` fails configuration until the product is approved and implemented. Link fetches Transactions only, with two years of history. It also asks for consent to Investments and Liabilities, which Plaid neither fetches nor bills until their endpoints are called, so turning those pages on later needs no re-consent. The Debts and Investments pages offer manual balance tracking if the capability is disabled or unavailable.

After `npm run build`, run `node --test tests/web/accounts.test.mjs` to verify the rendered account information and actions. For interaction verification, create a manual account with a blank balance, edit it, and cancel and confirm archiving. The smoke workflow uploads the render test results for [PFA1-28](https://yashwanth91007178.atlassian.net/browse/PFA1-28).

## Transactions

Open `/transactions` for a month's transactions and totals. The page renders on the server from `GET /api/v1/transactions` and `GET /api/v1/transactions/summary`. It opens on the latest month with income or spending. Choose an account, month or category to narrow the list; the filters are kept in the URL, so a reload or a shared link keeps them. The cards show income, spending and the number of transactions for the filtered month in each currency, with transfers excluded. Spending shows as negative and income and refunds as positive. Transactions load 50 at a time, newest first; **Next page** follows the API cursor and **Back to newest** returns to the first page. Account names include archived accounts, so older transactions still show where they came from.

Changes are made on the same page, in a dialog, and the page reloads its data with the filters and page kept:

- **Record transaction** posts income or spending on an active manual account (`POST /api/v1/transactions`). Linked accounts sync from Plaid. Without a chosen category, merchant rules decide.
- **Add category** creates an income or spending category (`POST /api/v1/categories`). A name that already exists for that kind is refused.
- **Add merchant rule** files a merchant's new transactions under a category from a date on (`POST /api/v1/category-rules`). The higher priority wins when rules overlap.
- Each row's menu, except on transfers, offers **Category** (`PUT /api/v1/transactions/{id}/category`), which a later rule won't override. It also offers **Split** or **Edit split** (`PUT /api/v1/transactions/{id}/splits`). A split needs two or more categories of the transaction's kind, with amounts that keep its sign and add up exactly to it. The dialog shows what is left to allocate. **Remove split** clears it.

The list marks split transactions from the `split` flag on `GET /api/v1/transactions`.

After `npm run build`, run `node --test tests/web/transactions.test.mjs` for the filter, render and server action checks. `python scripts/check_database.py` checks the split flag in `check_transaction_filters.py`. The smoke workflow uploads results for [PFA1-29](https://yashwanth91007178.atlassian.net/browse/PFA1-29).

## Workspace feature screens

The workspace includes Budgets, Debts, Income, Investments, Goals, Bills, Reports, Documents, AI Assistant, Settings, and Connect account. Budgets, Debts, Income, Reports, Documents, Investments, Goals, and Bills read owner data through FastAPI and render on the server for each request. Documents previews and confirms statement and loan schedule imports, as described in [FX valuation and file imports](fx-and-imports.md). Apply the Alembic head to a local synthetic database to exercise these screens.

- Budgets shows one month from `GET /api/v1/budgets?month=`; the month links move between months and keep the choice in the URL. Each currency has planned (with any rollover carried from last month), spent and remaining amounts. Each category shows spending against its available amount, and **Upcoming budget review** lists the categories over budget and those at 80% or more. **New budget** sets a monthly amount for a spending category in USD or INR, with `PUT /api/v1/budgets`; each category's **Edit** changes its amount and rollover for the month shown. Saving a category, month and currency that already has a budget replaces it. Only spending categories are offered; without one, the dialog points to the Transactions page to add one. After `npm run build`, run `node --test tests/web/budgets.test.mjs` for the form rules, the page and its server action.
- Income lists every pay period from `GET /api/v1/payroll` with its net, gross and deductions. Each currency shows net pay received this month, the next expected paycheck and the total not yet received. A paycheck past its expected date without a receipt is marked overdue. **Add expected pay** records a pay period with `POST /api/v1/payroll`. It takes the deposit account (an active manual asset account), the period, the expected date, gross pay, deductions and net pay. Net pay must equal gross pay less deductions; the form shows that figure and checks it before saving. **Record receipt**, on each unreceived pay period, posts the net pay to the deposit account on the date received (`PUT /api/v1/payroll/{id}/receipt`). A second receipt on another date is refused. After `npm run build`, run `node --test tests/web/income.test.mjs` for the form rules, the page and its server actions.
- Reports shows one month in USD or INR from `GET /api/v1/reports/financial`: net cash flow, savings rate (net cash flow as a share of income, to one decimal place), net worth at the end of the month, and spending by category with each category's share. Missing exchange rates or an incomplete net worth are shown as unavailable and named, never as zero. **Export CSV** downloads the same report through `/reports/export`.
- Amounts are added, compared and turned into percentages as exact decimals by `src/lib/decimal.ts`; nothing passes through floating point except progress-bar widths.

- Investment sales record proceeds and disposed cost. Update the holding separately to reflect remaining quantity and basis. Simple gain combines realized gains, unrealized gains, and dividends. Simple return divides that gain by current plus disposed basis. Contributions are tracked separately. Prices older than seven days are flagged while their last recorded values remain visible. Current positions use current stored FX quotes and activity uses quotes available on its recorded date. Time-weighted return requires valuations at cash-flow boundaries.
- Goal progress comes from dated contributions in the goal currency. A forecast assumes the stated monthly contribution starts one month after the current UTC date and repeats without growth or interest. Completion uses the first recorded date on which contributions reach the target.
- The bill calendar shows unpaid overdue obligations and amounts due in the next 30 days by currency. Monthly schedules use the original due day and fall back to the last day in shorter months. In-app reminders follow the bill's IANA time zone and can be enabled or disabled per bill. Recording an occurrence as paid updates the calendar without executing a payment. **Suggestions to review** lists expenses that repeat in past charges. **Track as a bill** opens the bill form prefilled with the merchant, amount and estimated next date; the owner sets the real due date, how often it repeats, the time zone and reminders. `POST /api/v1/recurring-expenses/accept` saves the bill and the decision in one transaction, so a rejected bill leaves the suggestion in place, and a second acceptance is refused with 409. The accepted expense also stays in the Overview's upcoming payments. **Dismiss** stops suggesting it. After `npm run build`, run `node --test tests/web/bills.test.mjs`; `python scripts/check_database.py` runs `check_bill_suggestions.py`.

Each screen has a route folder with its own `page.tsx`, styled with Tailwind classes. Keep screen data and feature-specific components alongside their route. The shared parts in `apps/web/src/components/page-layout.tsx` provide the common header, summary cards, and panels.

Workspace pages show only figures that come from the API. Every page that loads owner data has an unavailable state, from the shared `ErrorState`, and an empty state, from `EmptyState`. An unavailable API never signs the owner out. Settings describes how currencies and dates work today; saved preferences need an API first. The AI Assistant controls stay disabled until the assistant exists.

After `npm run build`, run `node --test tests/web/feature-screens.test.mjs` to verify that each of the eleven routes exists, the static ones render, and `globals.css` is the only stylesheet. It also fails if a workspace source file has a sample-data name, imports one, or writes an amount into the code, such as `$3,500` or `amount: "12350.00"`. Run `node --test tests/web/finance-screens.test.mjs` to render Budgets, Income and Reports against a synthetic API. The smoke workflow uploads both results.

### Stored debts

The Debts page lists the owner's debts from `GET /api/v1/debts?include_closed=true`. Each row shows the term, start date, amount borrowed, minimum payment, the annual rate in effect today and any linked account. **Add a debt** asks for the name, currency, amount borrowed, minimum monthly payment, term in months (1 to 600), start date and annual rate. The start date can't be in the future. The rate is entered as a percentage and sent to `POST /api/v1/debts` as a decimal fraction, so 9.5% is stored as `0.095`. A debt can link to an open manual or linked liability account in its own currency.

From each row's menu you can:

- **Edit** the name and minimum payment (`PATCH /api/v1/debts/{id}`).
- Record a **Rate change** from a date (`PUT /api/v1/debts/{id}/rates`). Saving the same date again replaces that rate, and a rate can't start before the debt did.
- **Close** the debt.

A debt is never deleted. Closing keeps its rates and imported schedules. It removes the debt from the active list and from the Documents page, and blocks rate changes until it is reopened from **Closed debts**. Each change is recorded in the audit log. Amounts and rates come back as fixed-point decimal strings, so a stored zero is `0.00000000`. Revision `0019_debt_closing` adds `debts.closed_on`.

In the forecast, **Fill in from a stored debt** copies the name, currency, amount borrowed, minimum payment and rate history. When the debt is linked to an account that has a balance, the lender balance and its date are filled in too. Enter the next due date and any EMI or fee yourself.

`python scripts/check_database.py` runs `check_debts.py` against migrated PostgreSQL. After `npm run build`, run `node --test tests/web/debts.test.mjs` to check the page, its validation and its server actions against a synthetic API. The smoke workflow uploads the results.

## Install and accessibility checks

Paisa360 provides a web app manifest, standalone display settings, and install icons. Serve it on HTTPS or localhost and use the browser’s install menu where available.

The workspace is online-only. It registers no service worker and writes no app data to Cache Storage. Apply `Cache-Control: private, no-store` to owner-scoped API responses and authenticated views when they are introduced. Keep financial responses, page HTML, and session data out of future offline caches.

After `npm run build`, run `node --test tests/web/pwa.test.mjs` to check the built manifest, icons, document titles, language, and skip links. The smoke workflow uploads the results for [PFA1-31](https://yashwanth91007178.atlassian.net/browse/PFA1-31). Check keyboard navigation and visible focus at desktop and mobile widths, including opening and closing More, opening the cash-flow values table, and using filters and dialogs. Use axe for automated WCAG A and AA checks. Screen reader testing and the session-expiry journey need separate verification.

## End-to-end tests

[Playwright](https://playwright.dev/) drives the real web app, API and database through Chromium. The tests are in `tests/e2e` and the configuration is `playwright.config.ts`.

To run every flow locally, install Chromium once with `npm run e2e:browser`, build the web app with `npm run build`, and with Docker running:

```bash
PYTHONPATH=apps/api/src python scripts/e2e_stack.py
```

The script starts a disposable full stack and runs `npm run test:e2e`. Arguments after the script name are passed through, for example `-g budgets` or `--headed`. The stack is:

- PostgreSQL 17 in a Testcontainers container, migrated to head, with the runtime role the API uses in hosted environments;
- a stand-in for Supabase password sign-in on loopback, which E0 allows, accepting one synthetic owner with a password generated for each run;
- the API from source, with Plaid unset;
- the built web app, started by Playwright.

No bank, Plaid or Supabase service is contacted, and every run starts from an empty database. Each test creates its own records with unique names, so a retry doesn't collide with an earlier attempt.

The suite covers:

- sign-in to the overview, and the sign-in page refusing a wrong password (TC-E2E-001);
- adding, renaming and archiving manual accounts (TC-FE-004);
- recording, categorizing and splitting a transaction;
- setting and changing a budget;
- storing a debt and comparing payoff forecasts from it;
- previewing and confirming a statement import (TC-IMP-001);
- the CSV export;
- Plaid linking failing safely when Plaid isn't configured.

Plaid's own Link window is a third-party page that needs Plaid sandbox credentials, so it isn't automated. Rehearse it with the [Plaid Sandbox fixture](#plaid-sandbox-fixture). A setup step signs in once through the sign-in page, and a teardown step signs out, which revokes the session. The saved browser state in `tests/e2e/.auth/` holds the session cookie and is ignored by Git. Failed tests keep a screenshot and a trace in `test-results/e2e`, and the HTML report is in `playwright-report`.

The [end-to-end workflow](../.github/workflows/e2e.yml) runs the suite on pull requests to `main` and release branches, and uploads the report, traces and screenshots.

### E2 login smoke test

Run the workflow manually with the target `e2` to sign in to the deployed E2 site as the owner, reach the overview, and sign out. It needs, in the repository's `e2` environment:

- the `E2E_BASE_URL` variable, the site's `https://` origin;
- the `E2E_EMAIL` and `E2E_PASSWORD` secrets, the owner's sign-in.

Only tests tagged `@e2` run. To keep the password and session out of artifacts:

- traces are off, because they record request headers, including the session cookie;
- there is no HTML report, because it shows the typed password;
- only failure screenshots are uploaded.

GitHub masks the secrets in the log. To run it from a terminal, set `E2E_TARGET=e2` and those three values, then run `npm run test:e2e`.

The workflow installs with `npm ci --ignore-scripts`, which is safe because no locked package or workspace has an install script, and runs Playwright through npm scripts. It doesn't use `npx`, which can download and run a package the lockfile doesn't pin.

## Synthetic finance fixture

The fixture uses one fictional owner, stable UUIDs, fixed effective dates, and decimal strings. The January grocery totals are USD 40.00 and INR 850.00. The USD 40.00 checking-to-card payment is a transfer and leaves those totals unchanged. Annual loan rates are decimal fractions, so `0.0950` represents 9.5%.

When the schema is available, map the fixture to owner-scoped records using its stable IDs and write the seed in one transaction. Verify that two runs against a disposable E0 database produce the same record counts and balanced journals. The persistence entry point must reject E3 independently of the local command guard.
