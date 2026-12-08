"""Request and response types that every feature shares."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

DecimalString = Annotated[str, Field(strict=True, pattern=r"^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$")]
# A trimmed, non-empty display name.
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
# A decimal amount as a string: up to 16 whole digits and 8 decimal places.
Amount = Annotated[str, Field(strict=True, pattern=r"^-?(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?$")]
# Headers for every response that carries the owner's data.
PRIVATE = {"Cache-Control": "private, no-store"}


class Input(BaseModel):
    """Base for request bodies: unknown fields are rejected."""

    model_config = ConfigDict(extra="forbid")


class Money(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount: DecimalString
    currency: Literal["USD", "INR"]
