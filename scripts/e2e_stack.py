"""Run the Playwright end-to-end suite against a disposable full stack (PFA1-105).

Starts PostgreSQL in a container, migrates it, serves a stand-in for Supabase password
sign-in on loopback, and runs the API from source. Playwright then starts the built web
app and signs in as one synthetic owner. Every run starts from an empty database, and no
bank, Plaid or Supabase service is contacted. Arguments are passed to `playwright test`.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from secrets import token_hex
from urllib.error import URLError
from urllib.request import urlopen
from uuid import UUID

from alembic import command
from alembic.config import Config
from check_migrations import provision_runtime, runtime_url
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.pool import NullPool
from testcontainers.community.postgres import PostgresContainer

ROOT = Path(__file__).resolve().parents[1]
OWNER = UUID("00000000-0000-4000-8000-0000000e2e01")
EMAIL = "owner@paisa360.test"


def prepare_database(target: str) -> None:
    """Migrate an empty database, with the parts of Supabase the schema expects."""
    engine = create_engine(
        make_url(target).set(drivername="postgresql+psycopg"), poolclass=NullPool
    )
    with engine.begin() as db:
        for role in ("anon", "authenticated", "service_role"):
            db.exec_driver_sql(f"CREATE ROLE {role} NOLOGIN")
        db.exec_driver_sql("CREATE SCHEMA auth")
        db.exec_driver_sql("CREATE TABLE auth.users (id uuid PRIMARY KEY)")
        db.execute(text("INSERT INTO auth.users VALUES (:id)"), {"id": OWNER})
    os.environ["MIGRATION_DATABASE_URL"] = target
    command.upgrade(Config(ROOT / "apps/api/alembic.ini"), "head")
    with engine.begin() as db:
        provision_runtime(db)
    engine.dispose()


def supabase_stand_in(password: str) -> ThreadingHTTPServer:
    """Answer Supabase's password grant for the synthetic owner, and refuse anything else."""

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length) or b"{}")
            if self.path != "/auth/v1/token?grant_type=password" or body != {
                "email": EMAIL,
                "password": password,
            }:
                self.send_response(400)
                self.end_headers()
                return
            user = {
                "id": str(OWNER),
                "email": EMAIL,
                "email_confirmed_at": "2026-01-01T00:00:00Z",
                "is_anonymous": False,
            }
            payload = json.dumps({"user": user}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, format: str, *args: object) -> None:
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def wait_for(url: str, process: subprocess.Popen[bytes], seconds: float = 90) -> None:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"The API exited with {process.returncode} before it was ready.")
        try:
            with urlopen(url, timeout=2) as response:
                if response.status == 200:
                    return
        except URLError, OSError:
            pass
        time.sleep(0.5)
    raise TimeoutError(f"{url} was not ready within {seconds} seconds.")


def api_environment(target: str, supabase: str, session_db: str) -> dict[str, str]:
    """E0 settings for the API, with Plaid and any hosted configuration left out."""
    keep = {
        name: value
        for name, value in os.environ.items()
        if not name.startswith(("PLAID_", "ENABLE_PLAID", "SUPABASE_", "PAISA360_", "DATABASE"))
        and name not in {"APP_ENV", "METRICS_TOKEN", "MIGRATION_DATABASE_URL"}
    }
    source = str(ROOT / "apps/api/src")
    return {
        **keep,
        "PYTHONPATH": os.pathsep.join(filter(None, [source, os.environ.get("PYTHONPATH")])),
        "APP_ENV": "e0",
        "DATABASE_URL": runtime_url(target),
        "SUPABASE_URL": supabase,
        "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_e2e",
        "PAISA360_OWNER_ID": str(OWNER),
        "PAISA360_SESSION_DB": session_db,
    }


def serve_api(port: int) -> None:
    """Serve the API on a selector event loop: psycopg's async mode can't use the Windows
    default, the proactor loop."""
    import asyncio

    import uvicorn

    server = uvicorn.Server(
        uvicorn.Config("paisa360_api.main:app", host="127.0.0.1", port=port, log_level="warning")
    )
    asyncio.run(server.serve(), loop_factory=asyncio.SelectorEventLoop)


def main() -> int:
    password = token_hex(16)
    work = Path(tempfile.mkdtemp(prefix="paisa360-e2e-"))
    with PostgresContainer(
        "postgres:17",
        username="paisa360_e2e",
        password=token_hex(16),
        dbname="paisa360_e2e",
        driver=None,
    ) as postgres:
        target = postgres.get_connection_url()
        prepare_database(target)
        supabase = supabase_stand_in(password)
        api_port = int(os.environ.get("E2E_API_PORT", "8765"))
        api = subprocess.Popen(
            [sys.executable, __file__, "--serve-api", str(api_port)],
            cwd=ROOT,
            env=api_environment(
                target,
                f"http://127.0.0.1:{supabase.server_address[1]}",
                str(work / "sessions.sqlite3"),
            ),
        )
        try:
            wait_for(f"http://127.0.0.1:{api_port}/health/live", api)
            npm = shutil.which("npm") or "npm"
            return subprocess.run(
                [npm, "run", "test:e2e", "--", *sys.argv[1:]],
                cwd=ROOT,
                env={
                    **os.environ,
                    "E2E_API_ORIGIN": f"http://127.0.0.1:{api_port}",
                    "E2E_EMAIL": EMAIL,
                    "E2E_PASSWORD": password,
                },
                check=False,
            ).returncode
        finally:
            api.terminate()
            api.wait(timeout=30)
            supabase.shutdown()
            shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    if sys.argv[1:2] == ["--serve-api"]:
        serve_api(int(sys.argv[2]))
    else:
        sys.exit(main())
