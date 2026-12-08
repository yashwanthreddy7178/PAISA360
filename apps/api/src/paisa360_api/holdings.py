from datetime import UTC, datetime
from decimal import localcontext
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response
from pydantic import AwareDatetime, ConfigDict, Field, computed_field, model_validator
from sqlalchemy import Select, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.decimals import DecimalText
from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.financial import PRIVATE
from paisa360_api.manual_accounts import Name
from paisa360_api.modules.ledger.domain.entities import Currency
from paisa360_api.persistence.models import Holding, User
from paisa360_api.transaction_management import Input

router = APIRouter(prefix="/holdings")
HoldingDecimal = Annotated[DecimalText, Field(ge=0, max_digits=28, decimal_places=12)]
Quantity = Annotated[DecimalText, Field(gt=0, max_digits=28, decimal_places=12)]
Country = Annotated[str, Field(pattern=r"^[A-Z]{2}$")]


class HoldingInput(Input):
    instrument_key: Name
    quantity: Quantity
    acquisition_cost: HoldingDecimal
    currency: Currency
    asset_class: Name
    country: Country
    unit_price: HoldingDecimal | None = None
    price_as_of: AwareDatetime | None = None

    @model_validator(mode="after")
    def check_price(self) -> HoldingInput:
        if (self.unit_price is None) != (self.price_as_of is None):
            raise ValueError("Provide both unit price and price timestamp, or leave both blank.")
        if self.price_as_of is not None and self.price_as_of > datetime.now(UTC):
            raise ValueError("Price timestamp must not be in the future.")
        return self


class HoldingView(HoldingInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID

    @computed_field  # type: ignore[prop-decorator]
    @property
    def price_source(self) -> Literal["manual"] | None:
        return "manual" if self.unit_price is not None else None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def market_value(self) -> DecimalText | None:
        if self.unit_price is None:
            return None
        with localcontext() as context:
            context.prec = 56
            return self.quantity * self.unit_price


def manual_holdings(owner: UUID) -> Select[tuple[Holding]]:
    return select(Holding).where(Holding.owner_id == owner, Holding.account_id.is_(None))


async def find_holding(session: AsyncSession, owner: UUID, holding_id: UUID) -> Holding:
    holding = await session.scalar(
        manual_holdings(owner).where(Holding.id == holding_id).with_for_update()
    )
    if holding is None:
        raise HTTPException(status_code=404)
    return holding


@router.get("", operation_id="listHoldings")
async def list_holdings(
    owner: AuthenticatedOwner, session: FinancialSession, response: Response
) -> list[HoldingView]:
    rows = await session.scalars(
        manual_holdings(owner).order_by(Holding.instrument_key, Holding.id)
    )
    response.headers.update(PRIVATE)
    return [HoldingView.model_validate(row) for row in rows]


@router.post("", status_code=201, operation_id="createHolding")
async def create_holding(
    owner: AuthenticatedOwner, session: FinancialSession, data: HoldingInput, response: Response
) -> HoldingView:
    await session.execute(insert(User).values(id=owner).on_conflict_do_nothing())
    holding = Holding(owner_id=owner, effective_at=datetime.now(UTC), **data.model_dump())
    session.add(holding)
    await session.flush()
    response.headers.update(PRIVATE)
    return HoldingView.model_validate(holding)


@router.put("/{holding_id}", operation_id="updateHolding")
async def update_holding(
    holding_id: UUID,
    owner: AuthenticatedOwner,
    session: FinancialSession,
    data: HoldingInput,
    response: Response,
) -> HoldingView:
    holding = await find_holding(session, owner, holding_id)
    for field, value in data.model_dump().items():
        setattr(holding, field, value)
    response.headers.update(PRIVATE)
    return HoldingView.model_validate(holding)


@router.delete("/{holding_id}", status_code=204, operation_id="deleteHolding")
async def delete_holding(
    holding_id: UUID, owner: AuthenticatedOwner, session: FinancialSession
) -> Response:
    await session.delete(await find_holding(session, owner, holding_id))
    return Response(status_code=204, headers=PRIVATE)
