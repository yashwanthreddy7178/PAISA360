"""Scan the API image with Trivy and enforce the release rules (PFA1-98).

Writes a CycloneDX SBOM (sbom.cdx.json), the full vulnerability and secret report
(trivy-report.json) and a table of high and critical findings (trivy.log) to the
repository root. Adds a count of findings to the GitHub job summary, without details, so
the summary can't repeat a secret. Fails on any secret and on any critical vulnerability
that has a fix.

Trivy must be on PATH. CI installs it with .github/actions/setup-trivy, which pins the
release by SHA-256. Without arguments, this scans the image that the API image workflow
keeps. The deploy script calls scan() with the digest it is about to deploy.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from collections import Counter
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
# The tag that check_reproducible_image.py --keep gives the image in the API image workflow.
IMAGE = "paisa360-api:scan"
SBOM = ROOT / "sbom.cdx.json"
REPORT = ROOT / "trivy-report.json"
LOG = ROOT / "trivy.log"
SEVERITIES = ("CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN")


def step(message: str) -> None:
    print(f"[image-scan] {message}", flush=True)


def trivy(*args: str, capture: bool = False) -> str:
    result = subprocess.run(
        ["trivy", "image", "--image-src", "docker", "--no-progress", *args],
        cwd=ROOT,
        text=True,
        stdout=subprocess.PIPE if capture else None,
        check=True,
    )
    return result.stdout or ""


def vulnerabilities(report: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        vulnerability
        for result in report.get("Results") or []
        for vulnerability in result.get("Vulnerabilities") or []
    ]


def secret_count(report: dict[str, Any]) -> int:
    return sum(len(result.get("Secrets") or []) for result in report.get("Results") or [])


def summarize(sbom: dict[str, Any], report: dict[str, Any]) -> str:
    found: Counter[str] = Counter()
    fixable: Counter[str] = Counter()
    for vulnerability in vulnerabilities(report):
        severity = vulnerability.get("Severity", "UNKNOWN")
        found[severity] += 1
        if vulnerability.get("FixedVersion"):
            fixable[severity] += 1
    lines = [
        "### API image scan",
        "",
        "| Check | Result |",
        "| --- | --- |",
        f"| SBOM components | {len(sbom.get('components') or [])} |",
        f"| Secrets | {secret_count(report)} |",
    ]
    lines += [
        f"| {severity.title()} vulnerabilities | {found[severity]}, {fixable[severity]} with a fix |"
        for severity in SEVERITIES
        if found[severity]
    ]
    if not found:
        lines.append("| Vulnerabilities | 0 |")
    return "\n".join(lines) + "\n"


def violations(report: dict[str, Any]) -> list[str]:
    problems = []
    if secrets := secret_count(report):
        problems.append(f"{secrets} secrets")
    critical = [
        vulnerability
        for vulnerability in vulnerabilities(report)
        if vulnerability.get("Severity") == "CRITICAL" and vulnerability.get("FixedVersion")
    ]
    # PFA1-97 raises this to HIGH after the base image refresh.
    if critical:
        problems.append(f"{len(critical)} critical vulnerabilities that have a fix")
    return problems


def scan(image: str) -> str:
    if shutil.which("trivy") is None:
        raise SystemExit(
            "Trivy is not on PATH. Install the release pinned in .github/actions/setup-trivy."
        )
    step(f"scanning {image}")
    trivy("--format", "cyclonedx", "--output", str(SBOM), image)
    trivy("--scanners", "vuln,secret", "--format", "json", "--output", str(REPORT), image)
    table = trivy(
        "--scanners", "vuln,secret", "--skip-db-update", "--severity", "HIGH,CRITICAL", image,
        capture=True,
    )  # fmt: skip
    LOG.write_text(table, encoding="utf-8")
    print(table, flush=True)
    sbom = json.loads(SBOM.read_text(encoding="utf-8"))
    report = json.loads(REPORT.read_text(encoding="utf-8"))
    summary = summarize(sbom, report)
    print(summary, flush=True)
    if job_summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(job_summary, "a", encoding="utf-8") as handle:
            handle.write(summary)
    if problems := violations(report):
        raise SystemExit(
            f"The image failed the scan: {' and '.join(problems)}. "
            f"See {LOG.name} and {REPORT.name}."
        )
    components = len(sbom.get("components") or [])
    return f"no secrets and no critical vulnerability with a fix ({components} SBOM components)"


def main() -> None:
    step(f"PASS {scan(IMAGE)}")


if __name__ == "__main__":
    main()
