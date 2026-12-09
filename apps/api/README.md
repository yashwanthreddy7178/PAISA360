# Paisa360 API

The backend, built with FastAPI on Python 3.14, async SQLAlchemy and PostgreSQL, with Alembic for schema changes. It owns every financial rule and every authorization decision. The [web app](../web/README.md) only displays results and sends changes.

**Start reading at [main.py](src/paisa360_api/main.py).** `create_app()` builds the app, connects its dependencies and mounts every feature's router under `/api/v1`. **Then open the feature you need in [modules/](src/paisa360_api/modules)**: each feature is one folder.

## How a request is handled

```
HTTP request ──► routes in modules/<feature>/ ──► require_owner (signed-in owner)
                      │                           get_financial_session (database session)
                      ▼
               the feature's rules ──► persistence/models.py ──► PostgreSQL
```

- [auth.py](src/paisa360_api/auth.py) checks the password with Supabase and issues revocable sessions. [dependencies.py](src/paisa360_api/dependencies.py) turns the session into the owner's ID (`require_owner`) and opens a database session for the request.
- Every query filters by `owner_id`, so one owner's data never reaches another. The API also connects to PostgreSQL as a limited role with row policies (migration `0018_api_role`).
- Money is `Decimal`, never `float`. Responses send amounts as fixed-point strings ([decimals.py](src/paisa360_api/decimals.py)).
- Errors use the RFC 9457 problem format ([errors.py](src/paisa360_api/errors.py)).

## Where each feature lives

Paths are under `src/paisa360_api/modules/`. URLs are under `/api/v1` unless they start with `/health`.

| Feature | URL | Folder and files |
| --- | --- | --- |
| Account list and balances | `/accounts` | `accounts/`: `summaries.py`, and the `domain/`, `application/` and `infrastructure/` layers |
| Manual accounts | `/manual-accounts` | `accounts/manual.py` |
| Transactions, categories and splits | `/transactions`, `/categories`, `/category-rules` | `transactions/`: `routes.py`, `category_rules.py`, and the reconciliation layers |
| Budgets | `/budgets` | `budgets/routes.py` |
| Bills and reminders | `/bills` | `bills/routes.py` |
| Recurring expense suggestions | `/recurring-expenses` | `bills/recurring.py` |
| Income (payroll) | `/payroll` | `income/payroll.py` |
| Stored debts | `/debts` | `debts/records.py` |
| Debt payoff forecasts | `/debts/scenarios` | `debts/scenarios.py`, using the forecast engine in `debts/`: `debt_account.py`, `interest.py`, `schedule.py`, `strategies.py` |
| Statement imports | `/statement-imports` | `imports/statements.py` |
| Loan schedule imports | `/loan-schedule-imports` | `imports/loan_schedules.py` |
| Goals | `/goals` | `goals/routes.py` |
| Holdings and portfolio | `/holdings`, `/portfolio` | `investments/`: `holdings.py`, `allocation.py`, `returns.py` |
| Exchange rates | `/fx-rates` | `fx/`: `routes.py`, `rates.py` (rules), `rate_store.py` (storage) |
| Dashboard and reports | `/dashboard`, `/reports/financial` | `reports/routes.py` |
| Record lookup and CSV export | `/imports/{id}`, `/connections/{id}`, `/exports/financial` | `export/`: `routes.py`, `reader.py` |
| Plaid linking and webhooks | `/plaid/...` | `plaid/`: `link.py`, `webhook.py`, `exchange.py`, `connections.py`, `credentials.py`, `token_crypto.py`, and `client.py`, which reaches Plaid's Sandbox, or Production in E3 |
| Plaid background sync | not HTTP | `plaid/initial_sync.py` and `plaid/transaction_sync.py`, run by [worker.py](src/paisa360_api/worker.py) through `jobs/` |
| Synthetic Plaid data | not HTTP | `plaid/sandbox.py` |
| Ledger (journal entries and postings) | not HTTP | `ledger/` |
| Background job outbox | not HTTP | `jobs/`: `job.py` and `outbox.py` |
| Sign-in and sessions | `/auth/session` | `auth.py`, at the package root because every feature uses it |
| Health and metrics | `/health/live`, `/health/ready`, `/metrics` | `main.py` and `health.py`, at the package root |

Each feature folder's `__init__.py` describes the feature in one or two lines.

## Folder map

```
apps/api/
├── pyproject.toml, requirements.lock.txt   Package definition and hash-pinned dependencies
├── alembic.ini, migrations/versions/       Schema changes, numbered 0001_ to 0019_. Add new ones; never edit old ones.
├── db/schema-design.sql                    The reviewed starting schema that migration 0001 creates
└── src/paisa360_api/
    ├── main.py              Builds the app and mounts every feature's router
    ├── worker.py            Background worker app that processes queued Plaid jobs
    ├── config.py            Settings, read from environment variables. E2 and E3 refuse to
    │                        start without theirs (docs/hosted-environments.md)
    ├── auth.py              Sign-in and sessions
    ├── dependencies.py      Per-request dependencies: owner, database session, repositories
    ├── api_types.py         Request and response types every feature shares: Name, Amount, Money, Input
    ├── decimals.py          Fixed-point decimal strings in responses
    ├── errors.py            Problem-format error responses
    ├── health.py            Readiness and metrics
    ├── unit_of_work.py      The UnitOfWork interface: several repositories, one database transaction
    ├── persistence/         Database code every feature shares
    │   ├── models.py        ORM classes for every table
    │   ├── database.py      Engines and sessions
    │   └── unit_of_work.py  The SQL implementation of UnitOfWork
    └── modules/             One folder per feature (see the table above)
        └── <feature>/
            ├── __init__.py      What the feature is, and its URLs
            ├── routes.py        Its routes; larger features use several named files instead
            └── domain/, application/, infrastructure/, presentation/
                                 Frozen layers: only accounts, ledger and transactions
```

Only shared code may live at the package root and in `persistence/`. [tests/test_api_architecture.py](../../tests/test_api_architecture.py) fails if a feature file is added there, and tells you to put it under `modules/`.

### Layers

Accounts, ledger and transactions split their code into these layers:

| Layer | Holds | May import |
| --- | --- | --- |
| `domain/` | Pure rules and types. No FastAPI, SQLAlchemy or Plaid. | Its own `domain/` and the standard library |
| `application/` | Use cases, and the interfaces (ports) they need | `domain/`, `application/` and the standard library |
| `infrastructure/` | SQLAlchemy code that implements those interfaces | Any of its own layers except `presentation/` |
| `presentation/` | HTTP request models | Its own `presentation/`, `application/` and `domain/` |

A layer never imports another feature's layers. The architecture test checks these rules for every layer folder. A feature's top-level files, such as `routes.py`, may use other features. For example, the dashboard in `reports/` reads budgets and recurring-expense suggestions.

The layers are frozen. No other feature adds them, and these three don't add new ones. The architecture test fails on either. New code can go into an existing layer, or into a plain module in the feature package, such as `routes.py`. Flattening a layer away is fine.

## Adding an endpoint

1. Add the route to the feature's routes file. For a new feature, create `modules/<feature>/` with an `__init__.py` that describes it and a `routes.py` with an `APIRouter`, then mount the router in `main.py`.
2. Get the owner with `require_owner`, and filter every query by `owner_id`. Use `Input` from `api_types.py` as the base for request bodies, so unknown fields are rejected.
3. If the database changes, add a migration in `migrations/versions/` and the matching class in `persistence/models.py`.
4. Add the endpoint to [packages/contracts/openapi.json](../../packages/contracts/openapi.json) and run `npm run contracts:generate`. Give new schemas new component names, and don't change published ones.
5. Add unit tests in `tests/test_<feature>.py`. If the endpoint touches PostgreSQL, add a check in `scripts/check_<feature>.py` and list it in [scripts/check_database.py](../../scripts/check_database.py).
6. Add the feature to the table above.

## Running and testing

From the repository root, with the project virtual environment active. Setup is in the [README](../../README.md#build-and-verify) and the [local development guide](../../docs/local-development.md).

| Command | What it does |
| --- | --- |
| `make dev`, or `python scripts/dev.py dev` without make | Starts the local stack in Docker Compose |
| `python -m unittest discover -s tests` | Unit tests (`tests/test_*.py`), including the architecture test |
| `python scripts/check_database.py` | Database checks against a throwaway PostgreSQL container: migrations, owner isolation and each feature's queries (`scripts/check_*.py`) |
| `python -m ruff check apps/api/src tests scripts` and `python -m mypy apps/api/src tests scripts` | Lint and types |
| `npm run contracts:check` | The API contract and the generated client agree |
| `python scripts/e2e_stack.py` | End-to-end tests through the web app |
