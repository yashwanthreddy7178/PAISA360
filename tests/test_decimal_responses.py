"""PFA1-132: decimals reach clients as fixed-point strings, never in exponent form."""

import asyncio
import json
import unittest
from collections.abc import Iterator
from datetime import date
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from fastapi import Request
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from pydantic import TypeAdapter

from paisa360_api.decimals import DecimalText, fixed_point
from paisa360_api.dependencies import ApiDependencies, FinancialRecord
from paisa360_api.main import create_app
from paisa360_api.modules.accounts.manual import ManualAccount
from paisa360_api.modules.transactions.routes import MonthlyActivity


def api_routes(routes: list[Any]) -> Iterator[APIRoute]:
    for route in routes:
        if isinstance(route, APIRoute):
            yield route
        elif hasattr(route, "original_router"):
            yield from api_routes(route.original_router.routes)


def plain_decimals(node: object) -> int:
    """Decimal schemas that serialize with str(), which can use exponent notation."""
    if isinstance(node, dict):
        own = int(node.get("type") == "decimal" and "serialization" not in node)
        return own + sum(plain_decimals(value) for value in node.values())
    if isinstance(node, list):
        return sum(plain_decimals(item) for item in node)
    return 0


class DecimalResponseTest(unittest.TestCase):
    def test_fixed_point_keeps_scale_without_an_exponent(self) -> None:
        for value, expected in (
            (Decimal("0E-8"), "0.00000000"),
            (Decimal("1E+2"), "100"),
            (Decimal("1.5E-7"), "0.00000015"),
            (Decimal("-0.50000000"), "-0.50000000"),
            (Decimal("12345678901234567.12345678"), "12345678901234567.12345678"),
        ):
            self.assertEqual(fixed_point(value), expected)

    def test_every_response_writes_decimals_in_fixed_point(self) -> None:
        # The check itself: a bare Decimal is caught, a DecimalText one isn't.
        self.assertEqual(plain_decimals(TypeAdapter(Decimal).core_schema), 1)
        self.assertEqual(plain_decimals(TypeAdapter(DecimalText).core_schema), 0)
        routes = list(api_routes(create_app().routes))
        self.assertGreater(len(routes), 50, "Expected to check every API route.")
        offenders = [
            f"{','.join(sorted(route.methods or ()))} {route.path}"
            for route in routes
            if route.response_model is not None
            and plain_decimals(TypeAdapter(route.response_model).core_schema)
        ]
        self.assertEqual(offenders, [], "Use DecimalText for Decimal fields in responses.")

    def test_stored_zeros_are_sent_as_fixed_point_and_stay_decimals_in_python(self) -> None:
        activity = MonthlyActivity(
            month="2026-11",
            currency="USD",
            income=Decimal("0E-8"),
            expenses=Decimal("1E+2"),
            transactions=0,
        )
        sent = json.loads(activity.model_dump_json())
        self.assertEqual((sent["income"], sent["expenses"]), ("0.00000000", "100"))
        self.assertIsInstance(activity.model_dump()["income"], Decimal)
        account = ManualAccount(
            id=uuid4(),
            name="Synthetic card",
            currency="USD",
            kind="liability",
            opening_balance=Decimal("100.00000000"),
            balance=Decimal("0E-8"),
            opened_on=date(2026, 1, 1),
            archived_on=None,
        )
        self.assertEqual(json.loads(account.model_dump_json())["balance"], "0.00000000")

    def test_untyped_records_format_decimals(self) -> None:
        owner, record = uuid4(), uuid4()

        async def resolve(_: Request) -> UUID:
            return owner

        async def read(name: FinancialRecord, owner_id: UUID, record_id: UUID) -> dict[str, object]:
            return {"id": str(record_id), "balance": Decimal("0E-8"), "status": "done"}

        app = create_app(
            dependencies=ApiDependencies(resolve_owner=resolve, read_financial_record=read)
        )
        with TestClient(app, backend_options={"loop_factory": asyncio.SelectorEventLoop}) as client:
            response = client.get(f"/api/v1/imports/{record}")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["balance"], "0.00000000")


if __name__ == "__main__":
    unittest.main()
