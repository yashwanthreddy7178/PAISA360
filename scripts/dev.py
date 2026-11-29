"""Local developer commands shared by Make and Windows PowerShell."""

import argparse
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VENV = ROOT / ".venv"
PYTHON = VENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
NPM = "npm.cmd" if os.name == "nt" else "npm"
COMPOSE = ("docker", "compose")


def run(*command: str | Path) -> None:
    subprocess.run(command, cwd=ROOT, check=True)


def setup() -> None:
    pinned = (ROOT / ".python-version").read_text(encoding="utf-8").strip()
    actual = ".".join(map(str, sys.version_info[:3]))
    if actual != pinned:
        raise ValueError(f"Expected Python {pinned}, found {actual}.")
    if PYTHON.is_file():
        version = subprocess.check_output((PYTHON, "--version"), cwd=ROOT, text=True).strip()
        if version != f"Python {pinned}":
            raise ValueError(f"Expected Python {pinned} in .venv, found {version}.")
    else:
        run(sys.executable, "-m", "venv", VENV)
    run(NPM, "ci")
    run(
        PYTHON,
        "-m",
        "pip",
        "install",
        "--no-deps",
        "-r",
        "apps/api/requirements.lock.txt",
        "-r",
        "tests/requirements-dev.lock.txt",
    )
    run(PYTHON, "-m", "pip", "install", "--no-deps", "--no-build-isolation", "-e", "apps/api")
    run(PYTHON, "-m", "pip", "check")


def lint() -> None:
    run(PYTHON, "-m", "ruff", "check", "apps/api/src", "tests", "scripts")
    run(PYTHON, "-m", "ruff", "format", "--check", "apps/api/src", "tests", "scripts")
    run(NPM, "run", "lint")
    run(NPM, "run", "format:check")


def typecheck() -> None:
    run(PYTHON, "-m", "mypy", "apps/api/src", "tests", "scripts")
    run(NPM, "run", "typecheck")


def test() -> None:
    run(PYTHON, "-m", "unittest", "discover", "-s", "tests", "-v")
    run(NPM, "run", "contracts:check")


def build() -> None:
    run(NPM, "run", "build")
    run(PYTHON, "-m", "build", "--no-isolation", "--wheel", "apps/api")


def migrate() -> None:
    if not (ROOT / "apps/api/alembic.ini").is_file():
        raise ValueError("Migrations require the Alembic configuration from PFA1-41.")
    run(
        *COMPOSE,
        "run",
        "--rm",
        "api",
        "python",
        "-m",
        "alembic",
        "-c",
        "alembic.ini",
        "upgrade",
        "head",
    )


def seed() -> None:
    environment = os.environ.get("APP_ENV", "e0").strip().lower()
    if environment != "e0":
        raise ValueError("The local seed command is available only in E0.")
    if not (ROOT / "apps/api/src/paisa360_api/seed.py").is_file():
        raise ValueError("Database seeding requires the schema and the synthetic seed module.")
    run(*COMPOSE, "run", "--rm", "api", "python", "-m", "paisa360_api.seed")


def main() -> int:
    commands = {
        "setup": setup,
        "dev": lambda: run(*COMPOSE, "up", "--build", "--wait", "--wait-timeout", "120"),
        "stop": lambda: run(*COMPOSE, "down"),
        "lint": lint,
        "typecheck": typecheck,
        "test": test,
        "migrate": migrate,
        "seed": seed,
        "build": build,
    }
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=commands)
    args = parser.parse_args()
    try:
        commands[args.command]()
    except subprocess.CalledProcessError as error:
        return error.returncode if error.returncode > 0 else 1
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
