"""TC-BE-006 smoke verification against the shared contract."""

import json
import unittest
from pathlib import Path
from typing import Any

from paisa360_api.main import app


class ApiContractTest(unittest.TestCase):
    def test_health_schemas_match_backend(self) -> None:
        path = Path(__file__).resolve().parents[1] / "packages/contracts/openapi.json"
        contract = json.loads(path.read_text(encoding="utf-8"))
        runtime = app.openapi()
        self.assertEqual(runtime["info"]["version"], contract["info"]["version"])

        expected = contract["paths"]["/health/live"]["get"]
        self.assert_health_operation(expected, runtime["paths"]["/health/live"]["get"], runtime)

        versioned = contract["paths"]["/api/v1/health/live"]["get"]
        self.assertEqual(
            versioned["responses"]["200"]["$ref"], "#/paths/~1health~1live/get/responses/200"
        )
        self.assert_health_operation(
            {**versioned, "responses": expected["responses"]},
            runtime["paths"]["/api/v1/health/live"]["get"],
            runtime,
        )
        ready = contract["paths"]["/health/ready"]["get"]
        runtime_ready = runtime["paths"]["/health/ready"]["get"]
        self.assert_health_operation(ready, runtime_ready, runtime)
        self.assertEqual(ready["responses"]["503"]["$ref"], "#/components/responses/Problem")
        self.assertEqual(
            runtime_ready["responses"]["503"]["content"].keys(),
            contract["components"]["responses"]["Problem"]["content"].keys(),
        )

    def assert_health_operation(
        self, expected: dict[str, Any], actual: dict[str, Any], runtime: dict[str, Any]
    ) -> None:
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
