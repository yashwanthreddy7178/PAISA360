from pydantic import BaseModel, ConfigDict, Field

from paisa360_api.modules.accounts.application.pagination import (
    CURSOR_LENGTH,
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE,
)
from paisa360_api.modules.accounts.application.ports import AccountSort
from paisa360_api.modules.accounts.domain.entities import Currency


class AccountPageQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    limit: int = Field(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE)
    sort: AccountSort = "id"
    currency: Currency | None = None
    cursor: str | None = Field(default=None, min_length=CURSOR_LENGTH, max_length=CURSOR_LENGTH)
