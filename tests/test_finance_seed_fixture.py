"""Check the synthetic seed inputs and their expected spending totals."""

import json
import unittest
from decimal import Decimal
from pathlib import Path
from uuid import UUID

FIXTURE = Path(__file__).with_name("fixtures") / "finance-seed.json"


class FinanceSeedFixtureTest(unittest.TestCase):
    def test_record_ids_and_account_references(self) -> None:
        fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
        ids = [fixture["ownerId"]]
        for group in ("accounts", "transactions", "loans", "budgets"):
            ids.extend(row["id"] for row in fixture[group])
        self.assertEqual(len(set(map(UUID, ids))), len(ids))

        currencies = {row["id"]: row["currency"] for row in fixture["accounts"]}
        self.assertEqual(set(currencies.values()), {"USD", "INR"})
        for row in fixture["transactions"]:
            self.assertEqual(currencies[row["accountId"]], row["currency"])
            if row["kind"] == "transfer":
                self.assertNotEqual(row["accountId"], row["destinationAccountId"])
                self.assertEqual(currencies[row["destinationAccountId"]], row["currency"])

    def test_budget_totals_exclude_transfers(self) -> None:
        fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
        for budget in fixture["budgets"]:
            with self.subTest(currency=budget["currency"]):
                actual = sum(
                    (
                        Decimal(row["amount"])
                        for row in fixture["transactions"]
                        if row["kind"] == "expense"
                        and row["currency"] == budget["currency"]
                        and row["category"] == budget["category"]
                        and row["date"].startswith(budget["month"] + "-")
                    ),
                    Decimal("0.00"),
                )
                self.assertEqual(actual, Decimal(budget["expectedActual"]))
