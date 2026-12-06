"""Verify the production API image under hosted-platform conditions (PFA1-98).

Builds the web and release targets, migrates a disposable PostgreSQL database
with the release image, and runs the web image on an assigned PORT with a
read-only filesystem and E2 settings, as AWS Lambda and other container hosts
do. All credentials are synthetic and generated per run. The runner removes its
containers, network and images on exit.
"""

from __future__ import annotations

import argparse
import os
import secrets
import subprocess
import time
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
DOCKERFILE = "infrastructure/docker/api.Dockerfile"
DATABASE = "paisa360_check"
PORT = "5123"
ARBITRARY_USER = "54321:54321"
LAMBDA_ADAPTER = "/opt/extensions/lambda-adapter"
SUPABASE_CA = "/app/certs/supabase-root-2021-ca.crt"

# Runs in a container that shares the web container's network namespace.
PROBE = """
import json, sys, time, urllib.error, urllib.request

base = sys.argv[1]

def call(method, path, token=None):
    request = urllib.request.Request(base + path, method=method)
    if token:
        request.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(request, timeout=3) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()

deadline = time.monotonic() + 60
while True:
    try:
        status, body = call("GET", "/health/ready")
        if status == 200:
            break
    except OSError:
        pass
    if time.monotonic() > deadline:
        sys.exit("readiness did not return 200 within 60 seconds")
    time.sleep(1)
assert json.loads(body) == {"status": "ready"}, body
token = "A" * 43
status, _ = call("GET", "/api/v1/auth/session", token)
assert status == 401, f"unknown session returned {status}, expected 401"
status, _ = call("DELETE", "/api/v1/auth/session", token)
assert status == 204, f"sign-out returned {status}, expected 204"
print("probe: ready 200, unknown session 401, sign-out 204")
"""


def step(message: str) -> None:
    print(f"[api-image] {message}", flush=True)


def docker(
    *args: str,
    env: dict[str, str] | None = None,
    stdin: str | None = None,
    capture: bool = False,
    check: bool = True,
) -> str:
    result = subprocess.run(
        ["docker", *args],
        cwd=ROOT,
        env={**os.environ, **(env or {})},
        input=stdin,
        text=True,
        stdout=subprocess.PIPE if capture else None,
        check=check,
    )
    return (result.stdout or "").strip()


def wait_for_database(container: str) -> None:
    # The entrypoint's temporary init server listens only on the socket, so a
    # TCP probe succeeds only after initialization has finished.
    ready = (
        'test "$(cat /proc/1/comm)" = postgres '
        f"&& pg_isready -q -h 127.0.0.1 -U postgres -d {DATABASE}"
    )
    probe = ["docker", "exec", container, "sh", "-c", ready]
    deadline = time.monotonic() + 60
    while subprocess.run(probe, capture_output=True, check=False).returncode != 0:
        if time.monotonic() > deadline:
            raise SystemExit("PostgreSQL did not become ready within 60 seconds.")
        time.sleep(1)


def psql(container: str, sql: str) -> str:
    return docker(
        "exec",
        "-i",
        container,
        "psql",
        "-v",
        "ON_ERROR_STOP=1",
        "-qtA",
        "-U",
        "postgres",
        "-d",
        DATABASE,
        stdin=sql,
        capture=True,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--keep-image", action="store_true", help="keep the built web image")
    options = parser.parse_args()

    run_id = uuid4().hex[:12]
    web_image = f"paisa360-api-check:{run_id}"
    release_image = f"paisa360-api-check:{run_id}-release"
    network = f"paisa360-api-check-{run_id}"
    db = f"paisa360-api-check-db-{run_id}"
    web = f"paisa360-api-check-web-{run_id}"
    admin_password = secrets.token_urlsafe(24)
    runtime_password = secrets.token_urlsafe(24)
    secret_env = {
        "POSTGRES_PASSWORD": admin_password,
        "MIGRATION_DATABASE_URL": f"postgresql://postgres:{admin_password}@{db}:5432/{DATABASE}",
        "DATABASE_URL": f"postgresql://paisa360_runtime:{runtime_password}@{db}:5432/{DATABASE}",
    }
    try:
        step("building web and release targets")
        for target, tag in (("web", web_image), ("release", release_image)):
            docker("build", "-f", DOCKERFILE, "--target", target, "-t", tag, ".")
        user = docker("image", "inspect", web_image, "--format", "{{.Config.User}}", capture=True)
        if user.split(":")[0] in {"", "0", "root"}:
            raise SystemExit(f"Image user must be non-root, found {user!r}.")
        step(f"PASS image runs as non-root user {user}")
        # Lambda starts the adapter from /opt/extensions; verify-full TLS needs the CA.
        docker(
            "run", "--rm", "--entrypoint", "sh", web_image, "-c",
            f"test -x {LAMBDA_ADAPTER} && test -s {SUPABASE_CA}",
        )  # fmt: skip
        step("PASS Lambda Web Adapter and Supabase root CA are present")

        docker("network", "create", "--internal", network, capture=True)
        docker(
            "run", "-d", "--name", db, "--network", network,
            "-e", "POSTGRES_PASSWORD", "-e", f"POSTGRES_DB={DATABASE}",
            "postgres:17",
            env=secret_env, capture=True,
        )  # fmt: skip
        wait_for_database(db)
        # Synthetic Supabase prerequisites, then the runtime role the API uses.
        psql(db, (ROOT / "infrastructure/docker/e0-init.sql").read_text(encoding="utf-8"))
        psql(db, f"CREATE ROLE paisa360_runtime LOGIN PASSWORD '{runtime_password}';")

        release = (
            "run", "--rm", "--network", network, "--read-only",
            "--user", ARBITRARY_USER, "-e", "MIGRATION_DATABASE_URL", release_image,
        )  # fmt: skip
        step("running the release task twice")
        docker(*release, env=secret_env)
        docker(*release, env=secret_env)
        head = docker(
            "run", "--rm", release_image, "python", "-m", "alembic", "-c", "alembic.ini", "heads",
            capture=True,
        ).split()[0]  # fmt: skip
        current = psql(db, "SELECT version_num FROM paisa360_migrations.alembic_version;")
        if current != head:
            raise SystemExit(f"Database revision {current!r} does not match head {head!r}.")
        step(f"PASS release task migrated to {head} and a rerun was a no-op")

        # Documented runtime provisioning in docs/local-development.md.
        psql(
            db,
            "GRANT USAGE ON SCHEMA paisa360_auth TO paisa360_runtime;\n"
            "GRANT SELECT, INSERT, DELETE ON paisa360_auth.owner_sessions TO paisa360_runtime;\n"
            "CREATE POLICY runtime_sessions ON paisa360_auth.owner_sessions\n"
            "    TO paisa360_runtime USING (true) WITH CHECK (true);",
        )

        step(f"starting the web image with APP_ENV=e2 and PORT={PORT}")
        docker(
            "run", "-d", "--name", web, "--network", network, "--read-only",
            "-e", f"PORT={PORT}", "-e", "APP_ENV=e2", "-e", "PLAID_ENV=sandbox",
            "-e", "ENABLE_PLAID_LIVE=false",
            "-e", "SUPABASE_URL=https://synthetic-project.supabase.invalid",
            "-e", "SUPABASE_PUBLISHABLE_KEY=sb_publishable_synthetic_check",
            "-e", f"PAISA360_OWNER_ID={uuid4()}",
            "-e", "DATABASE_URL", "-e", "MIGRATION_DATABASE_URL",
            web_image,
            env=secret_env, capture=True,
        )  # fmt: skip
        # The probe shares the web container's network namespace and uses loopback.
        docker(
            "run", "-i", "--rm", "--network", f"container:{web}", web_image,
            "python", "-", f"http://127.0.0.1:{PORT}",
            stdin=PROBE,
        )  # fmt: skip
        # The platform router reaches the dyno on its external interface, so the
        # server must listen on 0.0.0.0. Read the socket table rather than connect.
        sockets = docker("exec", web, "cat", "/proc/net/tcp", capture=True).splitlines()[1:]
        listen = f"00000000:{int(PORT):04X}"
        if not any(row.split()[1] == listen and row.split()[3] == "0A" for row in sockets):
            raise SystemExit(f"The web process is not listening on 0.0.0.0:{PORT}.")
        step(f"PASS readiness and session store, listening on 0.0.0.0:{PORT}")

        uid = docker("exec", web, "id", "-u", capture=True)
        if uid == "0":
            raise SystemExit("The web process runs as root.")
        # Read variable names only, never values. DATABASE_URL is the positive control.
        names = docker(
            "exec", web, "sh", "-c", 'tr "\\0" "\\n" < /proc/1/environ | cut -d= -f1',
            capture=True,
        ).split()  # fmt: skip
        if "DATABASE_URL" not in names:
            raise SystemExit("Could not read the web process environment.")
        if "MIGRATION_DATABASE_URL" in names:
            raise SystemExit("The web process still holds MIGRATION_DATABASE_URL.")
        step(f"PASS web process runs as uid {uid} without the migration credential")

        started = time.monotonic()
        docker("stop", "--time", "30", web, capture=True)
        elapsed = time.monotonic() - started
        exit_code = docker("inspect", web, "--format", "{{.State.ExitCode}}", capture=True)
        if exit_code != "0" or elapsed >= 30:
            raise SystemExit(f"SIGTERM shutdown exited {exit_code} after {elapsed:.1f}s.")
        step(f"PASS SIGTERM shutdown exited 0 after {elapsed:.1f}s")

        image_id = docker("image", "inspect", web_image, "--format", "{{.Id}}", capture=True)
        step(f"all checks passed for image {image_id}")
    finally:
        for container in (web, db):
            subprocess.run(["docker", "rm", "-f", container], capture_output=True, check=False)
        subprocess.run(["docker", "network", "rm", network], capture_output=True, check=False)
        images = [release_image] if options.keep_image else [release_image, web_image]
        subprocess.run(["docker", "image", "rm", *images], capture_output=True, check=False)
        if options.keep_image:
            step(f"kept {web_image}")


if __name__ == "__main__":
    main()
