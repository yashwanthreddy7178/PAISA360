# PAISA360
Personal Finance Application

## Repository layout

| Path | Responsibility |
| --- | --- |
| `apps/web` | Next.js browser application |
| `apps/api` | FastAPI backend and Python package |
| `packages` | Shared contracts, generated API client, and reusable UI as they are introduced |
| `infrastructure` | Local services and deployment definitions |
| `config` | Versioned environment settings |
| `tests` | Repository-level tests |
| `docs` | Product and engineering documentation |

## Build and verify

Use Node.js **24.22.3**, npm **11.19.1**, and Python **3.14.10**. CI reads the runtime pins from `.nvmrc` and `.python-version`. On Windows with NVM, use `nvm install 24.22.3` and `nvm use 24.22.3`. From the repository root:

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

The [monorepo smoke workflow](.github/workflows/monorepo-smoke.yml) runs TC-ENV-005 on GitHub Actions. It builds both apps, checks the installed API's liveness route, and checks secret ignore rules using synthetic paths.

## Dependency updates

- For web dependencies, use `npm install --save-exact --workspace @paisa360/web <package>@<version>` and review the manifest and root lockfile together. Verify with `npm ci` and `npm audit`.
- For Python, update direct runtime dependencies in `apps/api/pyproject.toml` as needed and update the exact pins in `apps/api/requirements.lock.txt`, including any changed transitive dependencies. Keep platform markers and the setuptools pin aligned with the build configuration. Check in a fresh virtual environment using the build commands above. With pipx installed, run `pipx run --spec pip-audit==2.10.1 pip-audit --no-deps --disable-pip -r apps/api/requirements.lock.txt`.
- Update runtime pins, matching manifest constraints, and this README together. Record why a dependency is needed, review its license and advisory results, and get owner approval before adding paid packages or services.

## Documentation

- [Project glossary](docs/glossary.md)
- [Product requirements](docs/requirements.md)
- [Architecture review](docs/architecture/architecture-review.md)
- [Shared API contract](packages/contracts/README.md)
