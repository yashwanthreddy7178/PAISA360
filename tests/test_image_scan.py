"""PFA1-98: the image scan's release rules, with synthetic Trivy output."""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import scan_api_image

SECRET_TEXT = "synthetic-secret-value"


def report(*results: dict[str, Any]) -> dict[str, Any]:
    return {"Results": list(results)}


def vulnerability(severity: str, fixed: str = "") -> dict[str, Any]:
    return {"VulnerabilityID": "CVE-0000-0000", "Severity": severity, "FixedVersion": fixed}


class ImageScanTest(unittest.TestCase):
    def setUp(self) -> None:
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for name in ("SBOM", "REPORT", "LOG"):
            path = folder / getattr(scan_api_image, name).name
            self.enterContext(patch.object(scan_api_image, name, path))
        self.summary = folder / "summary.md"
        self.enterContext(
            patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(self.summary)}, clear=True)
        )
        self.enterContext(patch("shutil.which", return_value="trivy"))
        self.report: dict[str, Any] = report()
        self.calls: list[tuple[str, ...]] = []
        self.enterContext(patch.object(scan_api_image, "trivy", side_effect=self.fake_trivy))

    def fake_trivy(self, *args: str, capture: bool = False) -> str:
        self.calls.append(args)
        if "--output" in args:
            output = Path(args[args.index("--output") + 1])
            content = {"components": [{}, {}]} if "cyclonedx" in args else self.report
            output.write_text(json.dumps(content), encoding="utf-8")
        return "synthetic table\n" if capture else ""

    def test_a_clean_image_passes_and_records_counts(self) -> None:
        self.report = report(
            {"Vulnerabilities": [vulnerability("CRITICAL"), vulnerability("HIGH", "1.2")]}
        )
        with self.assertNoLogs(level="ERROR"):
            result = scan_api_image.scan("paisa360-api:synthetic")
        self.assertIn("no secrets and no critical vulnerability with a fix", result)
        self.assertIn("2 SBOM components", result)
        summary = self.summary.read_text(encoding="utf-8")
        self.assertIn("| Critical vulnerabilities | 1, 0 with a fix |", summary)
        self.assertIn("| High vulnerabilities | 1, 1 with a fix |", summary)
        self.assertEqual(scan_api_image.LOG.read_text(encoding="utf-8"), "synthetic table\n")
        self.assertTrue(all(call[-1] == "paisa360-api:synthetic" for call in self.calls))

    def test_any_secret_fails_without_repeating_it(self) -> None:
        self.report = report({"Secrets": [{"RuleID": "synthetic", "Match": SECRET_TEXT}]})
        with self.assertRaises(SystemExit) as failure:
            scan_api_image.scan("paisa360-api:synthetic")
        self.assertIn("1 secrets", str(failure.exception))
        summary = self.summary.read_text(encoding="utf-8")
        self.assertIn("| Secrets | 1 |", summary)
        self.assertNotIn(SECRET_TEXT, summary + str(failure.exception))

    def test_a_critical_vulnerability_with_a_fix_fails(self) -> None:
        self.report = report({"Vulnerabilities": [vulnerability("CRITICAL", "2.0")]})
        with self.assertRaises(SystemExit) as failure:
            scan_api_image.scan("paisa360-api:synthetic")
        self.assertIn("1 critical vulnerabilities that have a fix", str(failure.exception))

    def test_trivy_must_be_installed(self) -> None:
        with (
            patch("shutil.which", return_value=None),
            self.assertRaises(SystemExit) as failure,
        ):
            scan_api_image.scan("paisa360-api:synthetic")
        self.assertIn("setup-trivy", str(failure.exception))
        self.assertEqual(self.calls, [])


if __name__ == "__main__":
    unittest.main()
