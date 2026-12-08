import unittest
from decimal import Decimal
from uuid import uuid4

from fastapi.testclient import TestClient
from pydantic import ValidationError

from paisa360_api.main import create_app
from paisa360_api.modules.investments.holdings import HoldingView


def holding(**overrides: object) -> HoldingView:
    return HoldingView.model_validate(
        {
            "id": uuid4(),
            "instrument_key": "Synthetic index fund",
            "currency": "USD",
            "quantity": "0.123456789123",
            "acquisition_cost": "1.234567890123",
            "asset_class": "Equity",
            "country": "US",
            **overrides,
        }
    )


class HoldingsTest(unittest.TestCase):
    def test_fractional_market_value_preserves_precision(self) -> None:
        position = holding(unit_price="12.345678912345", price_as_of="2020-01-01T12:00:00Z")
        self.assertEqual(position.market_value, Decimal("1.524157878061644666423435"))
        self.assertEqual(position.price_source, "manual")

    def test_missing_price_differs_from_recorded_zero(self) -> None:
        self.assertIsNone(holding().market_value)
        zero = holding(unit_price="0", price_as_of="2020-01-01T12:00:00Z")
        self.assertEqual(zero.market_value, Decimal(0))
        self.assertEqual(zero.price_source, "manual")

    def test_invalid_amounts_and_incomplete_price_are_rejected(self) -> None:
        for overrides in [
            {"quantity": "0"},
            {"quantity": "0.0000000000001"},
            {"acquisition_cost": "10000000000000000"},
            {"unit_price": "2"},
        ]:
            with self.subTest(overrides=overrides), self.assertRaises(ValidationError):
                holding(**overrides)

    def test_routes_require_an_owner(self) -> None:
        with TestClient(create_app()) as client:
            for method, path in [
                ("GET", "/api/v1/holdings"),
                ("POST", "/api/v1/holdings"),
                ("PUT", f"/api/v1/holdings/{uuid4()}"),
                ("DELETE", f"/api/v1/holdings/{uuid4()}"),
            ]:
                with self.subTest(method=method):
                    self.assertEqual(client.request(method, path).status_code, 401)
