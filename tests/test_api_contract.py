"""TC-BE-006 smoke verification against the shared contract."""

import json
import unittest
from pathlib import Path

from paisa360_api.main import app


class ApiContractTest(unittest.TestCase):
    def test_liveness_schema_matches_backend(self) -> None:
        path = Path(__file__).resolve().parents[1] / "packages/contracts/openapi.json"
        contract = json.loads(path.read_text(encoding="utf-8"))
        runtime = app.openapi()
        self.assertEqual(runtime["info"]["version"], contract["info"]["version"])

        expected = contract["paths"]["/health/live"]["get"]
        actual = runtime["paths"]["/health/live"]["get"]
        self.assertEqual(actual["operationId"], expected["operationId"])
        expected_schema = expected["responses"]["200"]["content"]["application/json"]["schema"]
        actual_ref = actual["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        actual_schema = runtime["components"]["schemas"][actual_ref.rsplit("/", 1)[-1]]
        self.assertEqual(actual_schema["type"], expected_schema["type"])
        self.assertEqual(actual_schema["required"], expected_schema["required"])
        self.assertEqual(actual_schema["properties"].keys(), expected_schema["properties"].keys())
        self.assertEqual(
            {
                key: value
                for key, value in actual_schema["properties"]["status"].items()
                if key != "title"
            },
            expected_schema["properties"]["status"],
        )
