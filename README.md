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

Use Node.js 24, npm, and Python 3.14 for the CI baseline. From the repository root:

```powershell
npm ci
npm run build
python -m venv .venv
$apiPython = ".venv/Scripts/python.exe"
& $apiPython -m pip install build httpx
& $apiPython -m build --wheel apps/api
& $apiPython -m pip install apps/api/dist/paisa360_api-0.1.0-py3-none-any.whl
& $apiPython -m unittest discover -s tests -v
```

On macOS or Linux, use `.venv/bin/python` in place of the Windows virtual environment executable. Start the web app with `npm run dev --workspace @paisa360/web`. After installing the API wheel, start it with the virtual environment's Python and `-m uvicorn paisa360_api.main:app`, then request `http://127.0.0.1:8000/health/live`.

The [monorepo smoke workflow](.github/workflows/monorepo-smoke.yml) runs TC-ENV-005 on GitHub Actions. It builds both apps, checks the installed API's liveness route, and checks secret ignore rules using synthetic paths.

## Documentation

- [Project glossary](docs/glossary.md)
- [Product requirements](docs/requirements.md)
- [Architecture review](docs/architecture/architecture-review.md)
