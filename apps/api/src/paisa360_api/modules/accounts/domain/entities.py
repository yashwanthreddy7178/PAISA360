from dataclasses import dataclass
from typing import Literal
from uuid import UUID


@dataclass(frozen=True)
class Account:
    id: UUID
    owner_id: UUID
    name: str
    currency: Literal["USD", "INR"]
