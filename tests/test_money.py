import unittest
from dataclasses import FrozenInstanceError
from decimal import Decimal, localcontext
from typing import cast

from paisa360_api.modules.accounts.domain.money import Currency, Money


class MoneyTests(unittest.TestCase):
    def test_decimal_string_preserves_fractional_precision(self) -> None:
        amount = Decimal("1234567890123456.0123456700")
        value = Money(amount, "INR")
        self.assertEqual(Decimal(value.decimal_string()).as_tuple(), amount.as_tuple())
        with self.assertRaises(FrozenInstanceError):
            value.amount = Decimal(0)  # type: ignore[misc]

    def test_same_currency_arithmetic_is_exact_at_low_context_precision(self) -> None:
        left = Money(Decimal("999.00000001"), "USD")
        right = Money(Decimal("0.99999999"), "USD")
        with localcontext() as context:
            context.prec = 2
            self.assertEqual((left + right).decimal_string(), "1000.00000000")
            self.assertEqual((left - right).decimal_string(), "998.00000002")

    def test_invalid_values_and_cross_currency_arithmetic_are_rejected(self) -> None:
        usd = Money(Decimal(1), "USD")
        inr = Money(Decimal(1), "INR")
        with self.assertRaises(ValueError):
            Money(Decimal(1), cast(Currency, "GBP"))
        with self.assertRaises(TypeError):
            Money(Decimal("NaN"), "USD")
        with self.assertRaises(ValueError):
            usd + inr
        with self.assertRaises(ValueError):
            usd - inr
        with self.assertRaises(ValueError):
            usd.convert("INR", Decimal(0))

    def test_conversion_rounds_half_even_to_two_decimal_places(self) -> None:
        self.assertEqual(
            Money(Decimal("1.01"), "USD").convert("INR", Decimal("80.5")).decimal_string(),
            "81.30",
        )
        self.assertEqual(Money(Decimal("-1.015"), "INR").rounded().decimal_string(), "-1.02")
