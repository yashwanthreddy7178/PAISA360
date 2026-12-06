"""Deploy the production API image to AWS Lambda for E2 or E3 (PFA1-90, PFA1-98).

Builds the web image once per commit and pushes it to Amazon ECR, or reuses an
existing digest given with --image-digest. Applies Alembic migrations from that
exact image with MIGRATION_DATABASE_URL, points the Lambda function at the
digest and smoke-tests its function URL. Secrets come from the environment and
are never printed. The migration credential never reaches Lambda.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[1]
DOCKERFILE = "infrastructure/docker/api.Dockerfile"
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


class Aws:
    def __init__(self, region: str) -> None:
        self.region = region

    def __call__(self, *args: str) -> str:
        # Every Lambda call selects a field with --query, because full responses
        # include the function's environment variables.
        return run("aws", "--region", self.region, "--output", "text", *args, capture=True)

    def probe(self, *args: str) -> str | None:
        result = subprocess.run(
            ["aws", "--region", self.region, "--output", "text", *args],
            cwd=ROOT,
            text=True,
            capture_output=True,
            check=False,
        )
        value = result.stdout.strip()
        return value if result.returncode == 0 and value not in {"", "None"} else None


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


def source_commit() -> str:
    if commit := os.environ.get("GITHUB_SHA"):
        return commit
    if run("git", "status", "--porcelain", capture=True):
        raise SystemExit("Commit or stash local changes so the image matches its commit tag.")
    return run("git", "rev-parse", "HEAD", capture=True)


def image_details(aws: Aws, repository: str, image_id: str) -> tuple[str, str] | None:
    details = aws.probe(
        "ecr", "describe-images", "--repository-name", repository, "--image-ids", image_id,
        "--query", "imageDetails[0].[imageDigest,imageManifestMediaType]",
    )  # fmt: skip
    if details is None:
        return None
    digest, media_type = details.split()
    return digest, media_type


def build_and_push(aws: Aws, repository: str, repo_uri: str, commit: str) -> tuple[str, str]:
    tag = f"{repo_uri}:{commit}"
    if existing := image_details(aws, repository, f"imageTag={commit}"):
        step(f"reusing the image already pushed for {commit}")
        return existing
    step(f"building the web image for {commit}")
    run(
        "docker", "build", "--file", DOCKERFILE, "--target", "web", "--platform", "linux/amd64",
        "--provenance=false", "--sbom=false",
        "--label", f"org.opencontainers.image.revision={commit}", "--tag", tag, ".",
    )  # fmt: skip
    run("docker", "push", tag)
    pushed = image_details(aws, repository, f"imageTag={commit}")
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
    parser.add_argument("--environment", required=True, choices=["e2", "e3"])
    parser.add_argument("--image-digest", help="deploy this existing sha256 digest without a build")
    parser.add_argument("--region", default=os.environ.get("AWS_REGION") or "us-west-2")
    parser.add_argument("--repository", default="paisa360-api")
    parser.add_argument("--function", help="Lambda function name (default paisa360-<env>-api)")
    options = parser.parse_args()
    if options.image_digest and not re.fullmatch(r"sha256:[0-9a-f]{64}", options.image_digest):
        raise SystemExit("--image-digest must look like sha256:<64 hex characters>.")
    environment: str = options.environment
    function: str = options.function or f"paisa360-{environment}-api"
    check_environment(environment)

    aws = Aws(options.region)
    account = aws("sts", "get-caller-identity", "--query", "Account")
    registry = f"{account}.dkr.ecr.{options.region}.amazonaws.com"
    repo_uri = f"{registry}/{options.repository}"
    run(
        "docker", "login", "--username", "AWS", "--password-stdin", registry,
        stdin=aws("ecr", "get-login-password"),
    )  # fmt: skip
    try:
        if options.image_digest:
            commit = "promoted digest, see its first release record"
            found = image_details(aws, options.repository, f"imageDigest={options.image_digest}")
            if found is None:
                raise SystemExit(f"{options.image_digest} is not in {options.repository}.")
        else:
            commit = source_commit()
            found = build_and_push(aws, options.repository, repo_uri, commit)
        digest, media_type = found
        if media_type not in SINGLE_IMAGE_MANIFESTS:
            raise SystemExit(f"Lambda needs a single-platform image manifest, not {media_type}.")
        image = f"{repo_uri}@{digest}"
        step(f"image {image}")

        step("applying migrations from the same image")
        migrate = ("docker", "run", "--rm", "--read-only", "--env", "MIGRATION_DATABASE_URL", image)
        run(*migrate, PYTHON, "-m", "alembic", "-c", "alembic.ini", "upgrade", "head")
        current = run(
            *migrate, PYTHON, "-m", "alembic", "-c", "alembic.ini", "current", capture=True
        )
        revision = current.splitlines()[-1] if current else "unknown"
        step(f"PASS database at {revision}")

        if aws.probe("lambda", "get-function", "--function-name", function, "--query",
                     "Configuration.FunctionName") is None:  # fmt: skip
            raise SystemExit(
                f"Lambda function {function} does not exist yet. The image is pushed and the "
                f"database is migrated. Create the function with api_image_uri {image} as "
                "described in docs/hosted-environments.md, then run this deployment again."
            )

        step(f"updating {function} configuration and code")
        handle, path = tempfile.mkstemp(suffix=".json")
        try:
            with os.fdopen(handle, "w", encoding="utf-8") as file:
                payload = {"Variables": lambda_environment(environment)}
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

        url = aws(
            "lambda", "get-function-url-config", "--function-name", function,
            "--query", "FunctionUrl",
        ).rstrip("/")  # fmt: skip
        smoke_test(url)
        write_summary(
            {
                "Environment": environment,
                "Source commit": commit,
                "Image digest": digest,
                "Image": image,
                "Migration revision": revision,
                "Lambda function": function,
                "Function URL": url,
            }
        )
    finally:
        subprocess.run(["docker", "logout", registry], capture_output=True, check=False)


if __name__ == "__main__":
    main()
