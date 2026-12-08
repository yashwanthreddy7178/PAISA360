"""PFA1-35 contract checks using synthetic routes and sessions."""

import json
import unittest
from pathlib import Path
from uuid import UUID

import httpx
from fastapi import HTTPException, Request

from paisa360_api.api_types import Money
from paisa360_api.dependencies import ApiDependencies, AuthenticatedOwner
from paisa360_api.errors import Problem, problem_responses
from paisa360_api.main import create_app


class ApiValidationTest(unittest.IsolatedAsyncioTestCase):
    async def test_money_validation_and_owner_scope(self) -> None:
        owner, other = UUID(int=1), UUID(int=2)
        sessions = {"synthetic-owner": owner, "synthetic-other": other}
        records = {owner: Money(amount="0.00", currency="USD")}

        async def resolve_owner(request: Request) -> UUID | None:
            return sessions.get(request.cookies.get("session", ""))

        app = create_app(dependencies=ApiDependencies(resolve_owner=resolve_owner))

        @app.put("/synthetic", responses=problem_responses(401, 404, 422))
        async def update(scope: AuthenticatedOwner, money: Money) -> Money:
            if scope not in records:
                raise HTTPException(
                    404, "synthetic-private-detail", {"X-Secret": "synthetic-secret"}
                )
            records[scope] = money
            return money

        @app.get("/synthetic", responses=problem_responses(401, 404))
        async def read(scope: AuthenticatedOwner) -> Money:
            if scope not in records:
                raise HTTPException(404)
            return records[scope]

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            valid = {"amount": "-120.500", "currency": "USD"}
            owner_session = {"Cookie": "session=synthetic-owner"}
            other_session = {"Cookie": "session=synthetic-other", "X-Owner-ID": str(owner)}
            spoofed = {"X-Owner-ID": str(owner), "Authorization": "Bearer synthetic-secret"}
            for headers, status in ((spoofed, 401), (other_session, 404)):
                for method in ("GET", "PUT"):
                    response = await client.request(
                        method,
                        "/synthetic",
                        headers=headers,
                        json=valid if method == "PUT" else None,
                    )
                    self.assert_problem(response, status, f"HTTP_{status}")
            self.assertEqual(records[owner].amount, "0.00")
            self.assertNotIn(other, records)

            invalid = (
                {"amount": 120.5},
                {"amount": "1e3"},
                {"amount": "1,000.00"},
                {"amount": "12.50\n"},
                {"amount": "01.00"},
                {"amount": "synthetic-secret"},
                {"currency": "EUR"},
                {"ownerId": str(other)},
            )
            for fields in invalid:
                with self.subTest(fields=fields):
                    response = await client.put(
                        "/synthetic", headers=owner_session, json={**valid, **fields}
                    )
                    self.assert_problem(response, 422, "REQUEST_VALIDATION_FAILED")
            self.assertEqual(records[owner].amount, "0.00")
            updated = await client.put("/synthetic", headers=owner_session, json=valid)
            self.assertEqual(updated.status_code, 200)
            self.assertEqual(updated.json(), valid)
            self.assertEqual((await client.get("/synthetic", headers=owner_session)).json(), valid)

            document = (await client.get("/openapi.json")).json()
            validation = document["paths"]["/synthetic"]["put"]["responses"]["422"]["content"]
            self.assertEqual(set(validation), {"application/problem+json"})

    async def test_unconfigured_session_resolver_denies_access(self) -> None:
        app = create_app()

        @app.get("/synthetic")
        async def read(scope: AuthenticatedOwner) -> None:
            self.fail("Protected route ran without a session resolver")

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            self.assert_problem(await client.get("/synthetic"), 401, "HTTP_401")

    def test_runtime_models_match_published_contract(self) -> None:
        path = Path(__file__).resolve().parents[1] / "packages/contracts/openapi.json"
        schemas = json.loads(path.read_text(encoding="utf-8"))["components"]["schemas"]
        money = Money.model_json_schema()["properties"]
        self.assertEqual(money["amount"]["pattern"], schemas["DecimalString"]["pattern"])
        self.assertEqual(
            money["currency"]["enum"], schemas["Money"]["properties"]["currency"]["enum"]
        )
        problem = Problem.model_json_schema()
        self.assertEqual(set(problem["required"]), set(schemas["Problem"]["required"]))

    def assert_problem(self, response: httpx.Response, status: int, code: str) -> None:
        self.assertEqual(response.status_code, status)
        self.assertEqual(response.headers["content-type"], "application/problem+json")
        self.assertNotIn("X-Secret", response.headers)
        self.assertNotIn("synthetic-secret", response.text)
        self.assertNotIn("synthetic-private-detail", response.text)
        problem = Problem.model_validate(response.json())
        self.assertEqual(problem.status, status)
        self.assertEqual(problem.code, code)
        self.assertEqual(problem.correlationId, response.headers["X-Correlation-ID"])
        self.assertEqual(UUID(problem.correlationId).version, 4)
