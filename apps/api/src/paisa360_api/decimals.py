"""Decimals in API responses are fixed-point strings.

Pydantic writes a Decimal with str(), which switches to exponent notation for some
values. A zero read from a numeric(24,8) column is Decimal("0E-8") and would be sent as
"0E-8", which clients can't read as an amount. Response fields use DecimalText instead
of Decimal. In Python it is still a Decimal; only its JSON form changes.
"""

from decimal import Decimal
from typing import Annotated

from pydantic import PlainSerializer


def fixed_point(value: Decimal) -> str:
    """The value without an exponent, keeping its scale: Decimal("0E-8") is "0.00000000"."""
    return format(value, "f")


DecimalText = Annotated[Decimal, PlainSerializer(fixed_point, return_type=str, when_used="json")]
