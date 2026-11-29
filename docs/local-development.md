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
| `dev` | Build and start both E0 containers, then wait for their HTTP health checks. |
| `stop` | Stop and remove the E0 containers and network. |
| `lint` | Run Ruff and ESLint plus the Ruff and Prettier formatting checks. |
| `typecheck` | Run mypy and strict TypeScript checks. |
| `test` | Run Python smoke tests with synthetic inputs and check that generated API types are current. |
| `migrate` | Apply Alembic migrations in E0. Currently exits with a prerequisite message until [PFA1-41](https://yashwanth91007178.atlassian.net/browse/PFA1-41) adds `apps/api/alembic.ini` and its dependencies. |
| `seed` | Run the synthetic seed command in E0. The [fixture](../tests/fixtures/finance-seed.json) is available for tests. Database seeding requires migrations and the persistence module tracked in [PFA1-23](https://yashwanth91007178.atlassian.net/browse/PFA1-23). |
| `build` | Produce the Next.js production build and FastAPI wheel locally. |

Open the web app at `http://127.0.0.1:3000/`. The API listens on `http://127.0.0.1:8000/`. Both ports are published to loopback. Application source is mounted read-only and both development servers watch for changes. Keep real financial data and credentials out of E0.

Commands return a nonzero status on failure. For a failed startup, inspect `docker compose logs`, confirm ports 3000 and 8000 are free, and run `make stop` or its PowerShell equivalent before retrying.

## Synthetic finance fixture

The fixture uses one fictional owner, stable UUIDs, fixed effective dates, and decimal strings. The January grocery totals are USD 40.00 and INR 850.00. The USD 40.00 checking-to-card payment is a transfer and leaves those totals unchanged. Annual loan rates are decimal fractions, so `0.0950` represents 9.5%.

When the schema is available, map the fixture to owner-scoped records using its stable IDs and write the seed in one transaction. Verify that two runs against a disposable E0 database produce the same record counts and balanced journals. The persistence entry point must reject E3 independently of the local command guard.
