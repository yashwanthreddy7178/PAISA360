# PAISA360
Personal Finance Application

## Repository layout

| Path | Responsibility |
| --- | --- |
| `apps/web` | Next.js browser application. Start with its [code map](apps/web/README.md). |
| `apps/api` | FastAPI backend and Python package. Start with its [code map](apps/api/README.md). |
| `packages` | Shared OpenAPI contract and generated TypeScript client |
| `infrastructure` | Local services and deployment definitions |
| `config` | Versioned environment settings |
| `tests` | Repository-level tests |
| `docs` | Product and engineering documentation |

## Build and verify

See the [local development guide](docs/local-development.md) for the Makefile targets, native Windows commands, and E0 Docker Compose setup. See [hosted environments](docs/hosted-environments.md) for E2 staging, the E3 production plan, and release verification.

Use Node.js **24.22.3**, npm **11.19.1**, and Python **3.14.10**. CI reads the runtime pins from `.nvmrc` and `.python-version`. The `engines` field in `package.json` accepts any Node.js 24 and npm 11 release, because hosted builders such as Vercel select only the major version. With `engine-strict`, npm still rejects other major versions. On Windows with NVM, use `nvm install 24.22.3` and `nvm use 24.22.3`. From the repository root:

```powershell
npm ci
npm run build
python -m venv .venv
$apiPython = ".venv/Scripts/python.exe"
& $apiPython -m pip install --no-deps -r apps/api/requirements.lock.txt
& $apiPython -m build --no-isolation --wheel apps/api
& $apiPython -m pip install --no-deps apps/api/dist/paisa360_api-0.1.0-py3-none-any.whl
& $apiPython -m pip check
& $apiPython -m unittest discover -s tests -v
```

On macOS or Linux, use `.venv/bin/python` in place of the Windows virtual environment executable. Start the web app with `npm run dev --workspace @paisa360/web`. After installing the API wheel, start it with the virtual environment's Python and `-m uvicorn paisa360_api.main:app`, then request `http://127.0.0.1:8000/health/live`.

The [monorepo smoke workflow](.github/workflows/monorepo-smoke.yml) runs TC-ENV-005 on pull requests targeting `release` or `release/**`, such as `release/12.15`. It builds both apps, checks their HTTP responses in E0, verifies container teardown, and checks secret ignore rules using synthetic paths.

The [API contract workflow](.github/workflows/api-contract.yml) and [secret scan workflow](.github/workflows/secret-scan.yml) run on pushes to `main` and on pull requests targeting those same release branches. The contract workflow also runs on pull requests targeting `main`. EarlyBird scans tracked files in the checked-out snapshot and sets the minimum severity and confidence to high for both reporting and failure. Detected secret values are masked in logs. Push scans run after GitHub accepts the push and cover the snapshot at that event. Local setup requires no EarlyBird install or hook.

The [Playwright workflow](.github/workflows/e2e.yml) runs the synthetic browser suite on pull requests to `main` and release branches. Its separate manual E2 job exercises sign-in, Overview, and sign-out on staging. The [API image workflow](.github/workflows/api-image.yml) checks reproducibility, container startup, and the image scan for relevant pull requests.

For release-branch pull requests, the expected GitHub check names are `smoke`, `contract`, `migrations`, and `earlybird`. Configure required checks on the matching release branches to enforce them before merge. Select only checks triggered for the target branch. A passing historical run verifies execution; branch rules control enforcement.

## Dependency updates

- For web dependencies, use `npm install --save-exact --workspace @paisa360/web <package>@<version>` and review the manifest and root lockfile together. Verify with `npm ci` and `npm audit`.
- For Python, update direct runtime dependencies in `apps/api/pyproject.toml` and update the exact pins and SHA-256 hashes in `apps/api/requirements.lock.txt` and `tests/requirements-dev.lock.txt` as needed. Include any changed transitive dependencies and hashes for distributions used on supported platforms. Keep platform markers and the setuptools pin aligned with the build configuration. In a fresh virtual environment, verify with `python -m pip install --require-hashes --only-binary :all: --no-binary plaid-python --no-deps -r apps/api/requirements.lock.txt -r tests/requirements-dev.lock.txt` and `python -m pip check`. With pipx installed, run `pipx run --spec pip-audit==2.10.1 pip-audit --no-deps --disable-pip -r apps/api/requirements.lock.txt -r tests/requirements-dev.lock.txt`.
- Update runtime pins, matching manifest constraints, and this README together. Record why a dependency is needed, and review its license and advisory results.

## Engineering checks

After completing the build setup, activate the project virtual environment so `python` refers to it. Install the pinned engineering tools and run the same checks as CI from the repository root.

```powershell
. .venv/Scripts/Activate.ps1
python -m pip install --no-deps -r tests/requirements-dev.lock.txt
python -m pip check
python -m ruff check apps/api/src tests scripts
python -m ruff format --check apps/api/src tests scripts
python -m mypy apps/api/src tests scripts
npm.cmd run check:web
python -m pre_commit install
python -m pre_commit run --all-files
```

On macOS or Linux, activate with `source .venv/bin/activate` and use `npm`. Keep the environment active when committing so pre-commit can run the pinned Python tools. The hook checks source and tooling changes before each commit. CI also runs the checks after a clean install. Work through the short [PR checklist](.github/pull_request_template.md) before merging.

## Documentation

- [Web app code map](apps/web/README.md) and [API code map](apps/api/README.md): where each feature lives
- [Project glossary](docs/glossary.md)
- [Product requirements](docs/requirements.md)
- [Project optimization guide](docs/project-optimization-guide.md)
- [Engineering handbook](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=229724) and [release evidence](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=1638401)
- [Debt forecast assumptions](docs/debt-forecasts.md)
- [FX valuation and file imports](docs/fx-and-imports.md)
- [Architecture review](docs/architecture/architecture-review.md)
- [PostgreSQL schema design](docs/architecture/postgresql-schema.md)
- [Shared API contract](packages/contracts/README.md)
