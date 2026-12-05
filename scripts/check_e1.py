"""Create a unique E1 Compose project and remove its resources on exit."""

import subprocess
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    compose = [
        "docker",
        "compose",
        "--env-file",
        ".env.example",
        "-f",
        "compose.e1.yaml",
        "--project-name",
        f"paisa360-e1-{uuid4().hex}",
    ]
    try:
        subprocess.run(
            [*compose, "up", "--build", "--exit-code-from", "check", "check"], cwd=ROOT, check=True
        )
    finally:
        subprocess.run(
            [*compose, "down", "--volumes", "--remove-orphans", "--rmi", "local"],
            cwd=ROOT,
            check=True,
        )


if __name__ == "__main__":
    main()
