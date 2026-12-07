"""Check that two clean builds of the API image have identical contents (PFA1-98).

Builds the web target twice from the working tree without the build cache. Then it
compares every file's path, type, permissions, owner and SHA-256, and the image
configuration that controls how the image runs. File times are ignored: Docker records
when each layer was built, so the image IDs of two builds differ even when every file
matches. Run it on a clean checkout of one commit.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import tarfile
from pathlib import Path
from typing import Any
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
DOCKERFILE = "infrastructure/docker/api.Dockerfile"
SHOWN = 20
KINDS = {
    tarfile.REGTYPE: "file",
    tarfile.AREGTYPE: "file",
    tarfile.DIRTYPE: "directory",
    tarfile.SYMTYPE: "symlink",
    tarfile.LNKTYPE: "hardlink",
    tarfile.CHRTYPE: "character device",
    tarfile.BLKTYPE: "block device",
    tarfile.FIFOTYPE: "fifo",
}
FIELDS = ("type", "mode", "uid", "gid", "content")

# Type, permissions, owner and group, and the SHA-256 or link target.
Entry = tuple[str, int, int, int, str]


def step(message: str) -> None:
    print(f"[image-repro] {message}", flush=True)


def docker(*args: str, capture: bool = False, check: bool = True) -> str:
    result = subprocess.run(
        ["docker", *args],
        cwd=ROOT,
        text=True,
        stdout=subprocess.PIPE if capture else None,
        check=check,
    )
    return (result.stdout or "").strip()


def build(tag: str) -> None:
    # The same options as the deploy build, without the cache.
    docker(
        "build", "--file", DOCKERFILE, "--target", "web", "--platform", "linux/amd64",
        "--provenance=false", "--sbom=false", "--no-cache", "--tag", tag, ".",
    )  # fmt: skip


def contents(image: str) -> dict[str, Entry]:
    container = docker("create", "--platform", "linux/amd64", image, capture=True)
    entries: dict[str, Entry] = {}
    try:
        with subprocess.Popen(["docker", "export", container], stdout=subprocess.PIPE) as export:
            assert export.stdout is not None
            with tarfile.open(fileobj=export.stdout, mode="r|") as archive:
                for member in archive:
                    if member.isfile():
                        digest = hashlib.sha256()
                        handle = archive.extractfile(member)
                        assert handle is not None
                        while chunk := handle.read(1 << 20):
                            digest.update(chunk)
                        detail = digest.hexdigest()
                    else:
                        detail = member.linkname
                    kind = KINDS.get(member.type, f"type {member.type!r}")
                    entries[member.name] = (kind, member.mode, member.uid, member.gid, detail)
        if export.returncode != 0:
            raise SystemExit(f"Exporting {image} failed.")
    finally:
        docker("rm", container, capture=True, check=False)
    return entries


def configuration(image: str) -> dict[str, Any]:
    details = json.loads(docker("image", "inspect", image, capture=True))[0]
    # Config holds the user, environment, command, health check and labels.
    return {
        "Config": details["Config"],
        "Architecture": details["Architecture"],
        "Os": details["Os"],
    }


def describe(path: str, first: Entry | None, second: Entry | None) -> str:
    if first is None or second is None:
        return f"{path}: only in the {'second' if first is None else 'first'} build"
    changed = [name for name, a, b in zip(FIELDS, first, second, strict=True) if a != b]
    return f"{path}: {', '.join(changed)} differ"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--keep", metavar="TAG", help="keep the first build under this tag, for example to scan it"
    )
    options = parser.parse_args()
    run_id = uuid4().hex[:12]
    first = options.keep or f"paisa360-api-repro:{run_id}-a"
    second = f"paisa360-api-repro:{run_id}-b"
    try:
        step("first clean build")
        build(first)
        step("second clean build")
        build(second)
        step("comparing files and configuration")
        a, b = contents(first), contents(second)
        differences = sorted(path for path in a.keys() | b.keys() if a.get(path) != b.get(path))
        for path in differences[:SHOWN]:
            step(f"DIFF {describe(path, a.get(path), b.get(path))}")
        if len(differences) > SHOWN:
            step(f"... and {len(differences) - SHOWN} more")
        same_config = configuration(first) == configuration(second)
        if not same_config:
            step("DIFF the image configuration differs")
        if differences or not same_config:
            raise SystemExit(f"Two clean builds differ in {len(differences)} paths.")
        files = sum(entry[0] == "file" for entry in a.values())
        step(
            f"PASS two clean builds match: {len(a)} paths ({files} files) have the same type, "
            "permissions, owner and SHA-256, and the image configuration is the same"
        )
        ids = {docker("image", "inspect", "--format", "{{.Id}}", tag, capture=True)
               for tag in (first, second)}  # fmt: skip
        if len(ids) == 2:
            step("image IDs differ because each build records its own file and layer times")
    finally:
        removable = [second] if options.keep else [first, second]
        docker("image", "rm", "--force", *removable, capture=True, check=False)


if __name__ == "__main__":
    main()
