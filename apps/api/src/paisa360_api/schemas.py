from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

DecimalString = Annotated[str, Field(strict=True, pattern=r"^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$")]


class Money(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount: DecimalString
    currency: Literal["USD", "INR"]
