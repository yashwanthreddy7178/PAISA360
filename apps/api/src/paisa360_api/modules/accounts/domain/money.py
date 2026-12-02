from __future__ import annotations

from dataclasses import dataclass
from decimal import ROUND_HALF_EVEN, Context, Decimal
from typing import Literal

type Currency = Literal["USD", "INR"]

MINOR_UNIT = Decimal("0.01")


@dataclass(frozen=True, slots=True)
class Money:
    amount: Decimal
    currency: Currency

    def __post_init__(self) -> None:
        if self.currency not in ("USD", "INR"):
            raise ValueError("Currency must be USD or INR.")
        if not isinstance(self.amount, Decimal) or not self.amount.is_finite():
            raise TypeError("Money requires a finite Decimal.")

    def decimal_string(self) -> str:
        return format(self.amount, "f")

    def rounded(self) -> Money:
        precision = max(1, self.amount.adjusted() + 4)
        context = Context(prec=precision, rounding=ROUND_HALF_EVEN)
        return Money(self.amount.quantize(MINOR_UNIT, context=context), self.currency)

    def __add__(self, other: Money) -> Money:
        if self.currency != other.currency:
            raise ValueError("Amounts in different currencies require conversion.")
        exponent = min(self.amount.as_tuple().exponent, other.amount.as_tuple().exponent)
        assert isinstance(exponent, int)
        precision = max(self.amount.adjusted(), other.amount.adjusted()) - exponent + 2
        context = Context(prec=precision)
        return Money(context.add(self.amount, other.amount), self.currency)

    def __sub__(self, other: Money) -> Money:
        return self + Money(other.amount.copy_negate(), other.currency)

    def convert(self, target: Currency, rate: Decimal) -> Money:
        if not isinstance(rate, Decimal) or not rate.is_finite() or rate <= 0:
            raise ValueError("FX rate must be a positive, finite Decimal.")
        precision = len(self.amount.as_tuple().digits) + len(rate.as_tuple().digits)
        amount = Context(prec=precision).multiply(self.amount, rate)
        return Money(amount, target).rounded()
