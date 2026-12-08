# Paisa360 API

The backend, built with FastAPI on Python 3.14, async SQLAlchemy and PostgreSQL, with Alembic for schema changes. It owns every financial rule and every authorization decision. The [web app](../web/README.md) only displays results and sends changes.

**Start reading at [main.py](src/paisa360_api/main.py).** `create_app()` builds the app, connects its dependencies and mounts every feature's router under `/api/v1`.

## How a request is handled

```
HTTP request ──► router in <feature>.py ──► require_owner (signed-in owner)
                      │                     get_financial_session (database session)
                      ▼
               rules in the same file or in modules/ ──► persistence/models.py ──► PostgreSQL
```

- [auth.py](src/paisa360_api/auth.py) checks the password with Supabase and issues revocable sessions. [dependencies.py](src/paisa360_api/dependencies.py) turns the session into the owner's ID (`require_owner`) and opens a database session for the request.
- Every query filters by `owner_id`, so one owner's data never reaches another. The API also connects to PostgreSQL as a limited role with row policies (migration `0018_api_role`).
- Money is `Decimal`, never `float`. Responses send amounts as fixed-point strings ([decimals.py](src/paisa360_api/decimals.py)).
- Errors use the RFC 9457 problem format ([errors.py](src/paisa360_api/errors.py)).

## Where each feature lives

URLs are under `/api/v1` unless they start with `/health`.

| Feature | URL | Code |
| --- | --- | --- |
| Sign-in and sessions | `/auth/session` | `auth.py` |
| Account list and balances | `/accounts` | `account_summaries.py`, `modules/accounts/` |
| Manual accounts | `/manual-accounts` | `manual_accounts.py` |
| Transactions, categories and splits | `/transactions`, `/categories`, `/category-rules` | `transaction_management.py`, `modules/transactions/`, `persistence/category_rules.py` |
| Budgets | `/budgets` | `budgets.py` |
| Bills and reminders | `/bills` | `bill_reminders.py` |
| Recurring expense suggestions | `/recurring-expenses` | `recurring_expenses.py` |
| Income (payroll) | `/payroll` | `payroll.py` |
| Stored debts | `/debts` | `debt_records.py` |
| Debt payoff forecasts | `/debts/scenarios` | `debt_scenarios.py`, plus the engine: `debt_accounts.py`, `debt_interest.py`, `debt_schedule.py`, `debt_strategies.py` |
| Loan schedule imports | `/loan-schedule-imports` | `loan_schedule_imports.py` |
| Statement imports | `/statement-imports` | `statement_imports.py` |
| Goals | `/goals` | `goals.py` |
| Holdings and portfolio | `/holdings`, `/portfolio` | `holdings.py`, `portfolio_allocation.py`, `portfolio_returns.py` |
| Exchange rates | `/fx-rates` | `fx_routes.py` (route), `fx.py` (rules), `persistence/fx.py` (storage) |
| Dashboard and reports | `/dashboard`, `/reports/financial` | `reporting.py` |
| Record lookup and CSV export | `/imports/{id}`, `/connections/{id}`, `/exports/financial` | `financial.py`, `persistence/export.py` |
| Plaid linking and webhooks | `/plaid/...` | `plaid_link.py`, `plaid_webhook.py`, `plaid_token_crypto.py`, `persistence/plaid_*.py` |
| Plaid background sync | not HTTP | `worker.py`, `persistence/plaid_initial_sync.py`, `modules/jobs/` |
| Health and metrics | `/health/live`, `/health/ready`, `/metrics` | `main.py`, `health.py` |

Some features are split across several files. PFA1-133 groups each feature into one package. Update this table when files move.

## Folder map

```
apps/api/
├── pyproject.toml, requirements.lock.txt   Package definition and hash-pinned dependencies
├── alembic.ini, migrations/versions/       Schema changes, numbered 0001_ to 0019_. Add new ones; never edit old ones.
├── db/schema-design.sql                    The reviewed starting schema that migration 0001 creates
└── src/paisa360_api/
    ├── main.py              Builds the app and mounts the routers
    ├── config.py            Settings, read from environment variables
    ├── dependencies.py      Per-request dependencies: owner, database session, repositories
    ├── auth.py              Sign-in and sessions
    ├── errors.py            Problem-format error responses
    ├── decimals.py          Fixed-point decimal strings in responses
    ├── schemas.py, ports.py Shared Money type and the UnitOfWork interface
    ├── worker.py            Background worker app that processes queued Plaid jobs
    ├── <feature>.py         One or more files per feature (see the table above)
    ├── persistence/         Database access
    │   ├── models.py        ORM classes for every table
    │   ├── database.py      Engines and sessions
    │   ├── unit_of_work.py  Commits several changes together or not at all
    │   └── plaid_*.py       Plaid connection storage, token exchange and sync steps
    └── modules/             Core areas in layers: accounts, ledger, transactions, jobs
        └── <area>/
            ├── domain/          Pure rules and entities. No FastAPI or SQLAlchemy.
            ├── application/     Use cases, and the interfaces (ports) they need
            ├── infrastructure/  SQLAlchemy and Celery code that implements those interfaces
            └── presentation/    HTTP-facing helpers
```

Inside `modules/`, each layer may only import the layers listed in [tests/test_api_architecture.py](../../tests/test_api_architecture.py). For example, `domain/` imports nothing else. The test fails if a file breaks this.

## Adding an endpoint

1. Add the route to the feature's file. For a new feature, create `<feature>.py` with an `APIRouter` and mount it in `main.py`.
2. Get the owner with `require_owner`, and filter every query by `owner_id`.
3. If the database changes, add a migration in `migrations/versions/` and the matching class in `persistence/models.py`.
4. Add the endpoint to [packages/contracts/openapi.json](../../packages/contracts/openapi.json) and run `npm run contracts:generate`. Give new schemas new component names, and don't change published ones.
5. Add unit tests in `tests/test_<feature>.py`. If the endpoint touches PostgreSQL, add a check in `scripts/check_<feature>.py` and list it in [scripts/check_database.py](../../scripts/check_database.py).

## Running and testing

From the repository root, with the project virtual environment active. Setup is in the [README](../../README.md#build-and-verify) and the [local development guide](../../docs/local-development.md).

| Command | What it does |
| --- | --- |
| `make dev`, or `python scripts/dev.py dev` without make | Starts the local stack in Docker Compose |
| `python -m unittest discover -s tests` | Unit tests (`tests/test_*.py`) |
| `python scripts/check_database.py` | Database checks against a throwaway PostgreSQL container: migrations, owner isolation and each feature's queries (`scripts/check_*.py`) |
| `python -m ruff check apps/api/src tests scripts` and `python -m mypy apps/api/src tests scripts` | Lint and types |
| `npm run contracts:check` | The API contract and the generated client agree |
| `python scripts/e2e_stack.py` | End-to-end tests through the web app |
