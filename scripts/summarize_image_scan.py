"""Summarize the API image's SBOM and Trivy report as a Markdown table (PFA1-98).

Usage: summarize_image_scan.py SBOM.cdx.json TRIVY-REPORT.json

Prints counts only, never finding details, so the summary can't repeat a secret.
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path
from typing import Any

SEVERITIES = ("CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN")


def summarize(sbom: dict[str, Any], report: dict[str, Any]) -> str:
    results = report.get("Results") or []
    secrets = sum(len(result.get("Secrets") or []) for result in results)
    found: Counter[str] = Counter()
    fixable: Counter[str] = Counter()
    for result in results:
        for vulnerability in result.get("Vulnerabilities") or []:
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
        f"| Secrets | {secrets} |",
    ]
    lines += [
        f"| {severity.title()} vulnerabilities | {found[severity]}, {fixable[severity]} with a fix |"
        for severity in SEVERITIES
        if found[severity]
    ]
    if not found:
        lines.append("| Vulnerabilities | 0 |")
    return "\n".join(lines) + "\n"


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    sbom, report = (json.loads(Path(name).read_text(encoding="utf-8")) for name in sys.argv[1:])
    sys.stdout.write(summarize(sbom, report))


if __name__ == "__main__":
    main()
