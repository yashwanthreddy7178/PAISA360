"""Deploy the production API image to AWS Lambda for E2 or E3 (PFA1-90, PFA1-98).

Builds the web image once per commit and pushes it to Amazon ECR, or reuses an
existing digest given with --image-digest. Scans that exact digest with Trivy and
stops on a secret or a fixable critical vulnerability, before anything changes.
Applies Alembic migrations from the same image with MIGRATION_DATABASE_URL, points
the Lambda function at the digest and smoke-tests its function URL. Then it points
the scheduled Plaid worker at the same digest and runs it once. Secrets come from
the environment and are never printed. The migration credential never reaches Lambda.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from scan_api_image import scan as scan_image

ROOT = Path(__file__).resolve().parents[1]
DOCKERFILE = "infrastructure/docker/api.Dockerfile"
# Command arguments come only from these constants and from validated AWS and
# Git output, never from command-line input or the process environment.
REGION = "us-west-2"
REPOSITORY = "paisa360-api"
FUNCTIONS = {"e2": "paisa360-e2-api", "e3": "paisa360-e3-api"}
WORKERS = {"e2": "paisa360-e2-worker", "e3": "paisa360-e3-worker"}
ACCOUNT_ID = re.compile(r"[0-9]{12}")
COMMIT = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
FUNCTION_URL = re.compile(r"https://[a-z0-9]+\.lambda-url\.us-west-2\.on\.aws")
PLAID_KEY_ID = re.compile(r"[a-zA-Z0-9_-]{1,32}")
PYTHON = "/opt/paisa360/bin/python"
SUPABASE_CA = "/app/certs/supabase-root-2021-ca.crt"
REQUIRED = ("DATABASE_URL", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "PAISA360_OWNER_ID")
OPTIONAL = (
    "METRICS_TOKEN",
    "PLAID_CLIENT_ID",
    "PLAID_SECRET",
    "PLAID_REDIRECT_URI",
    "PLAID_WEBHOOK_URL",
    "PLAID_TOKEN_ACTIVE_KEY",
    "PLAID_TOKEN_KEYS",
)
PLAID_CREDENTIALS = (
    "PLAID_CLIENT_ID",
    "PLAID_SECRET",
    "PLAID_TOKEN_ACTIVE_KEY",
    "PLAID_TOKEN_KEYS",
)
# The worker serves no browser requests, so it gets the database and Plaid only.
WORKER_VARIABLES = ("APP_ENV", "PLAID_ENV", "ENABLE_PLAID_LIVE", "DATABASE_URL", *PLAID_CREDENTIALS)
# Lambda rejects image indexes, including those that carry build attestations.
SINGLE_IMAGE_MANIFESTS = {
    "application/vnd.docker.distribution.manifest.v2+json",
    "application/vnd.oci.image.manifest.v1+json",
}


def step(message: str) -> None:
    print(f"[deploy-api] {message}", flush=True)


def run(*args: str, stdin: str | None = None, capture: bool = False) -> str:
    result = subprocess.run(
        list(args),
        cwd=ROOT,
        input=stdin,
        text=True,
        stdout=subprocess.PIPE if capture else subprocess.DEVNULL if stdin else None,
        check=True,
    )
    return (result.stdout or "").strip()


def aws(*args: str) -> str:
    # Every Lambda call selects a field with --query, because full responses
    # include the function's environment variables.
    return run("aws", "--region", REGION, "--output", "text", *args, capture=True)


def aws_probe(*args: str) -> str | None:
    result = subprocess.run(
        ["aws", "--region", REGION, "--output", "text", *args],
        cwd=ROOT,
        text=True,
        capture_output=True,
        check=False,
    )
    value = result.stdout.strip()
    return value if result.returncode == 0 and value not in {"", "None"} else None


def validated(pattern: re.Pattern[str], value: str, what: str) -> str:
    if not pattern.fullmatch(value):
        raise SystemExit(f"Unexpected {what}: {value!r}.")
    return value


def check_environment(environment: str) -> None:
    missing = [name for name in (*REQUIRED, "MIGRATION_DATABASE_URL") if not os.environ.get(name)]
    if missing:
        raise SystemExit(f"Set these variables for {environment}: {', '.join(missing)}.")
    users: set[str | None] = set()
    for name in ("DATABASE_URL", "MIGRATION_DATABASE_URL"):
        parts = urlsplit(os.environ[name])
        query = parse_qs(parts.query)
        if query.get("sslmode") != ["verify-full"] or not query.get("sslrootcert"):
            raise SystemExit(
                f"{name} must verify TLS: append ?sslmode=verify-full&sslrootcert={SUPABASE_CA}."
            )
        users.add(parts.username)
    if len(users) != 2:
        raise SystemExit("DATABASE_URL and MIGRATION_DATABASE_URL must use different roles.")
    runtime = urlsplit(os.environ["DATABASE_URL"])
    if (runtime.hostname or "").endswith(".pooler.supabase.com") and runtime.port != 6543:
        # Idle Lambda instances keep their connections. The session pooler admits only a few
        # clients, while the transaction pooler shares server connections between them.
        raise SystemExit("DATABASE_URL must use Supabase's transaction pooler on port 6543.")


def check_production(requested_digest: str | None) -> None:
    """Refuse E3 until the owner has approved it, and then only promote a tested digest."""
    # PFA1-91: production stays off until the go-live checklist in
    # docs/hosted-environments.md is signed off and this is set in the e3 environment.
    if os.environ.get("E3_DEPLOY_ENABLED") != "true":
        raise SystemExit(
            "E3 deployment is disabled. Set E3_DEPLOY_ENABLED=true only after the owner approves "
            "the E3 checklist in docs/hosted-environments.md."
        )
    if not requested_digest:
        raise SystemExit("E3 promotes the digest E2 tested. Pass --image-digest sha256:<digest>.")
    # The same rules as the API's E3 startup check, before anything changes.
    plaid = [name for name in OPTIONAL if name.startswith("PLAID_")]
    if not any(os.environ.get(name) for name in plaid):
        return  # E3 without Plaid: manual accounts and statement imports.
    if os.environ.get("PLAID_ENV") != "production" or os.environ.get("ENABLE_PLAID_LIVE") != "true":
        raise SystemExit(
            "E3 uses Plaid Production. Set PLAID_ENV=production and ENABLE_PLAID_LIVE=true."
        )
    if missing := [name for name in plaid if not os.environ.get(name)]:
        raise SystemExit(f"E3 with Plaid also needs {', '.join(missing)}.")
    try:
        keys = json.loads(os.environ["PLAID_TOKEN_KEYS"])
    except ValueError:
        keys = None
    key_ids = [*keys, os.environ["PLAID_TOKEN_ACTIVE_KEY"]] if isinstance(keys, dict) else []
    if not key_ids or not all(key_id.startswith("e3-") for key_id in key_ids):
        # E3 shares no key with another environment (TC-ENV-002).
        raise SystemExit("In E3, every Plaid token key ID starts with 'e3-'.")


def check_plaid() -> bool:
    """Return whether Plaid is configured, and reject a partial or malformed configuration."""
    present = [name for name in PLAID_CREDENTIALS if os.environ.get(name)]
    if not present:
        return False
    if missing := [name for name in PLAID_CREDENTIALS if name not in present]:
        # Without the key ring, Link opens but the API can't store the connection.
        raise SystemExit(f"Plaid needs all of its credentials. Set {', '.join(missing)}.")
    # The same rules as PlaidTokenCipher.from_env, checked before anything is deployed.
    try:
        keys = json.loads(os.environ["PLAID_TOKEN_KEYS"])
        valid = (
            isinstance(keys, dict)
            and os.environ["PLAID_TOKEN_ACTIVE_KEY"] in keys
            and all(
                PLAID_KEY_ID.fullmatch(key_id)
                and isinstance(key, str)
                and len(base64.b64decode(key, altchars=b"-_", validate=True)) == 32
                for key_id, key in keys.items()
            )
        )
    except ValueError:
        valid = False
    if not valid:
        raise SystemExit(
            "PLAID_TOKEN_KEYS must be a JSON object that maps key IDs to base64-encoded "
            '32-byte keys, such as {"e2-1": "<key>"}, and must include the key ID in '
            "PLAID_TOKEN_ACTIVE_KEY."
        )
    return True


def lambda_environment(environment: str) -> dict[str, str]:
    variables = {"APP_ENV": environment}
    if environment == "e2":
        variables |= {"PLAID_ENV": "sandbox", "ENABLE_PLAID_LIVE": "false"}
    else:
        variables |= {
            "PLAID_ENV": os.environ.get("PLAID_ENV") or "sandbox",
            "ENABLE_PLAID_LIVE": os.environ.get("ENABLE_PLAID_LIVE") or "false",
        }
    variables |= {name: os.environ[name] for name in REQUIRED}
    variables |= {name: value for name in OPTIONAL if (value := os.environ.get(name))}
    assert "MIGRATION_DATABASE_URL" not in variables
    return variables


def worker_environment(environment: str) -> dict[str, str]:
    api = lambda_environment(environment)
    variables = {name: api[name] for name in WORKER_VARIABLES}
    # The adapter forwards scheduled events to /events and reports 5xx answers as failed runs.
    return variables | {
        "AWS_LWA_PASS_THROUGH_PATH": "/events",
        "AWS_LWA_ERROR_STATUS_CODES": "500-599",
    }


def source_commit() -> str:
    # Actions checks out the triggering commit, so HEAD is the commit under deployment.
    if os.environ.get("GITHUB_ACTIONS") != "true" and run(
        "git", "status", "--porcelain", capture=True
    ):
        raise SystemExit("Commit or stash local changes so the image matches its commit tag.")
    return validated(COMMIT, run("git", "rev-parse", "HEAD", capture=True), "commit")


def parse_image(details: str) -> tuple[str, str]:
    digest, media_type = details.split()
    return validated(DIGEST, digest, "image digest"), media_type


def image_for_commit(commit: str) -> tuple[str, str] | None:
    details = aws_probe(
        "ecr", "describe-images", "--repository-name", REPOSITORY,
        "--image-ids", f"imageTag={commit}",
        "--query", "imageDetails[0].[imageDigest,imageManifestMediaType]",
    )  # fmt: skip
    return parse_image(details) if details else None


def image_for_digest(requested: str) -> tuple[str, str] | None:
    # Match in Python so the requested digest never becomes a command argument.
    listing = aws_probe(
        "ecr", "describe-images", "--repository-name", REPOSITORY,
        "--query", "imageDetails[].[imageDigest,imageManifestMediaType]",
    )  # fmt: skip
    for line in (listing or "").splitlines():
        digest, media_type = parse_image(line)
        if digest == requested:
            return digest, media_type
    return None


def build_and_push(repo_uri: str, commit: str) -> tuple[str, str]:
    tag = f"{repo_uri}:{commit}"
    if existing := image_for_commit(commit):
        step(f"reusing the image already pushed for {commit}")
        return existing
    step(f"building the web image for {commit}")
    run(
        "docker", "build", "--file", DOCKERFILE, "--target", "web", "--platform", "linux/amd64",
        "--provenance=false", "--sbom=false",
        "--label", f"org.opencontainers.image.revision={commit}", "--tag", tag, ".",
    )  # fmt: skip
    run("docker", "push", tag)
    pushed = image_for_commit(commit)
    if pushed is None:
        raise SystemExit(f"{tag} was pushed but ECR does not list it.")
    return pushed


def request(method: str, url: str, token: str | None = None) -> tuple[int, bytes]:
    call = urllib.request.Request(url, method=method)
    if token:
        call.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(call, timeout=30) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()


def smoke_test(base: str) -> None:
    deadline = time.monotonic() + 120
    status = 0
    while True:
        try:
            status, body = request("GET", f"{base}/health/ready")
            if status == 200 and json.loads(body) == {"status": "ready"}:
                break
        except OSError, ValueError:
            pass
        if time.monotonic() > deadline:
            raise SystemExit(f"Readiness did not return 200 within 120 seconds (last {status}).")
        time.sleep(5)
    token = "A" * 43
    status, _ = request("GET", f"{base}/api/v1/auth/session", token)
    if status != 401:
        raise SystemExit(f"An unknown session returned {status}, expected 401.")
    status, _ = request("DELETE", f"{base}/api/v1/auth/session", token)
    if status != 204:
        raise SystemExit(f"Sign-out returned {status}, expected 204.")
    step("PASS smoke test: ready 200, unknown session 401, sign-out 204")


def function_exists(function: str) -> bool:
    name = aws_probe(
        "lambda", "get-function", "--function-name", function,
        "--query", "Configuration.FunctionName",
    )  # fmt: skip
    return name is not None


def update_function(function: str, variables: dict[str, str], image: str, digest: str) -> None:
    step(f"updating {function} configuration and code")
    handle, path = tempfile.mkstemp(suffix=".json")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as file:
            payload = {"Variables": variables}
            json.dump({"FunctionName": function, "Environment": payload}, file)
        aws(
            "lambda", "update-function-configuration", "--cli-input-json", f"file://{path}",
            "--query", "LastUpdateStatus",
        )  # fmt: skip
    finally:
        os.unlink(path)
    aws("lambda", "wait", "function-updated-v2", "--function-name", function)
    aws(
        "lambda", "update-function-code", "--function-name", function, "--image-uri", image,
        "--query", "LastUpdateStatus",
    )  # fmt: skip
    aws("lambda", "wait", "function-updated-v2", "--function-name", function)
    resolved = aws(
        "lambda", "get-function", "--function-name", function,
        "--query", "Code.ResolvedImageUri",
    )  # fmt: skip
    if not resolved.endswith(digest):
        raise SystemExit(f"{function} resolved {resolved}, expected {digest}.")
    step(f"PASS {function} runs {digest}")


def run_worker(function: str) -> None:
    # Run once and wait, with the schedule's input. A failed run reports a function error.
    # A run that the adapter didn't route to /events has no processed count.
    handle, path = tempfile.mkstemp(suffix=".json")
    os.close(handle)
    try:
        error = aws(
            "lambda", "invoke", "--function-name", function,
            "--cli-binary-format", "raw-in-base64-out", "--payload", "{}",
            "--cli-read-timeout", "360", "--query", "FunctionError", path,
        )  # fmt: skip
        with open(path, encoding="utf-8") as file:
            result = file.read()
    finally:
        os.unlink(path)
    try:
        processed = json.loads(result)["processed"]
    except ValueError, TypeError, KeyError:
        processed = None
    if error not in {"", "None"} or not isinstance(processed, int):
        raise SystemExit(f"{function} failed its run. Check its CloudWatch logs.")
    step(f"PASS {function} ran and processed {processed} due Plaid jobs")


def write_summary(rows: dict[str, str]) -> None:
    for name, value in rows.items():
        step(f"{name}: {value}")
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        lines = ["| Release record | Value |", "| --- | --- |"]
        lines += [f"| {name} | `{value}` |" for name, value in rows.items()]
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write("\n".join(lines) + "\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--environment", required=True, choices=sorted(FUNCTIONS))
    parser.add_argument("--image-digest", help="deploy this existing sha256 digest without a build")
    options = parser.parse_args()
    requested_digest: str | None = options.image_digest
    if requested_digest:
        validated(DIGEST, requested_digest, "--image-digest")
    environment: str = options.environment
    function = FUNCTIONS[environment]
    worker = WORKERS[environment]
    if environment == "e3":
        check_production(requested_digest)
    check_environment(environment)
    plaid = check_plaid()
    if shutil.which("trivy") is None:
        raise SystemExit(
            "Trivy is not on PATH. Install the release pinned in .github/actions/setup-trivy."
        )

    account = validated(
        ACCOUNT_ID, aws("sts", "get-caller-identity", "--query", "Account"), "account"
    )
    registry = f"{account}.dkr.ecr.{REGION}.amazonaws.com"
    repo_uri = f"{registry}/{REPOSITORY}"
    run(
        "docker", "login", "--username", "AWS", "--password-stdin", registry,
        stdin=aws("ecr", "get-login-password"),
    )  # fmt: skip
    try:
        if requested_digest:
            commit = "promoted digest, see its first release record"
            found = image_for_digest(requested_digest)
            if found is None:
                raise SystemExit(f"{requested_digest} is not in {REPOSITORY}.")
        else:
            commit = source_commit()
            found = build_and_push(repo_uri, commit)
        digest, media_type = found
        if media_type not in SINGLE_IMAGE_MANIFESTS:
            raise SystemExit(f"Lambda needs a single-platform image manifest, not {media_type}.")
        image = f"{repo_uri}@{digest}"
        step(f"image {image}")

        # A promoted or reused digest may not be on this machine yet.
        run("docker", "pull", "--quiet", image)
        scanned = scan_image(image)
        step(f"PASS image scan: {scanned}")

        step("applying migrations from the same image")
        migrate = ("docker", "run", "--rm", "--read-only", "--env", "MIGRATION_DATABASE_URL", image)
        run(*migrate, PYTHON, "-m", "alembic", "-c", "alembic.ini", "upgrade", "head")
        current = run(
            *migrate, PYTHON, "-m", "alembic", "-c", "alembic.ini", "current", capture=True
        )
        revision = current.splitlines()[-1] if current else "unknown"
        step(f"PASS database at {revision}")

        if not function_exists(function):
            raise SystemExit(
                f"Lambda function {function} does not exist yet. The image is pushed and the "
                f"database is migrated. Create the function with api_image_uri {image} as "
                "described in docs/hosted-environments.md, then run this deployment again."
            )

        update_function(function, lambda_environment(environment), image, digest)

        url = aws(
            "lambda", "get-function-url-config", "--function-name", function,
            "--query", "FunctionUrl",
        ).rstrip("/")  # fmt: skip
        validated(FUNCTION_URL, url, "function URL")
        smoke_test(url)

        worker_record = worker
        if not function_exists(worker):
            # Before Terraform creates the worker, this role can't read it either.
            worker_record = "not created"
            step(f"{worker} does not exist yet, so Plaid account imports and syncs wait.")
        elif not plaid:
            raise SystemExit(f"{worker} needs Plaid. Set {', '.join(PLAID_CREDENTIALS)}.")
        else:
            update_function(worker, worker_environment(environment), image, digest)
            run_worker(worker)
        write_summary(
            {
                "Environment": environment,
                "Source commit": commit,
                "Image digest": digest,
                "Image": image,
                "Image scan": scanned,
                "Migration revision": revision,
                "Lambda function": function,
                "Function URL": url,
                "Plaid worker": worker_record,
            }
        )
    finally:
        subprocess.run(["docker", "logout", registry], capture_output=True, check=False)


if __name__ == "__main__":
    main()
