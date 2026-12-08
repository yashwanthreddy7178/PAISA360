from datetime import UTC, date, datetime, timedelta
from decimal import Decimal, localcontext
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Response
from pydantic import BaseModel, ConfigDict, model_validator
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from paisa360_api.decimals import DecimalText
from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.financial import PRIVATE
from paisa360_api.holdings import HoldingView, manual_holdings
from paisa360_api.manual_accounts import Amount
from paisa360_api.modules.ledger.domain.entities import Currency
from paisa360_api.persistence.fx import SqlRateStore
from paisa360_api.persistence.models import InvestmentActivity, User
from paisa360_api.transaction_management import Input

router = APIRouter(prefix="/portfolio")
ActivityKind = Literal["sale", "dividend", "contribution"]
PRICE_MAX_AGE = timedelta(days=7)


class ActivityInput(Input):
    kind: ActivityKind
    occurred_on: date
    currency: Currency
    amount: Amount
    disposed_cost: Amount | None = None

    @model_validator(mode="after")
    def validate_activity(self) -> ActivityInput:
        amount = Decimal(self.amount)
        if self.occurred_on > datetime.now(UTC).date():
            raise ValueError("Activity date must not be in the future.")
        if self.kind == "sale":
            if self.disposed_cost is None or Decimal(self.disposed_cost) < 0 or amount < 0:
                raise ValueError("Sales require nonnegative proceeds and disposed cost.")
        elif self.disposed_cost is not None or amount <= 0:
            raise ValueError("Dividends and contributions require a positive amount.")
        return self


class ActivityView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    kind: ActivityKind
    occurred_on: date
    currency: Currency
    amount: DecimalText
    disposed_cost: DecimalText | None


class PositionValuation(BaseModel):
    holding_id: UUID
    instrument_key: str
    price_as_of: datetime | None
    price_status: Literal["current", "stale", "missing"]
    market_value: DecimalText | None
    cost_basis: DecimalText | None
    unrealized_gain: DecimalText | None


class ReturnsView(BaseModel):
    currency: Currency
    positions: list[PositionValuation]
    activity: list[ActivityView]
    cost_basis: DecimalText | None
    market_value: DecimalText | None
    unrealized_gain: DecimalText | None
    realized_gain: DecimalText | None
    dividends: DecimalText | None
    contributions: DecimalText | None
    simple_gain: DecimalText | None
    simple_return_percent: DecimalText | None
    time_weighted_return_percent: None = None
    missing_activity_fx: list[UUID]


def subtotal(values: list[Decimal | None]) -> Decimal | None:
    if None in values:
        return None
    return sum((value for value in values if value is not None), Decimal(0))


@router.post("/activity", status_code=201, operation_id="recordInvestmentActivity")
async def record_activity(
    owner: AuthenticatedOwner, session: FinancialSession, data: ActivityInput, response: Response
) -> ActivityView:
    await session.execute(insert(User).values(id=owner).on_conflict_do_nothing())
    row = InvestmentActivity(
        owner_id=owner,
        kind=data.kind,
        occurred_on=data.occurred_on,
        currency=data.currency,
        amount=Decimal(data.amount),
        disposed_cost=Decimal(data.disposed_cost) if data.disposed_cost is not None else None,
    )
    session.add(row)
    await session.flush()
    response.headers.update(PRIVATE)
    return ActivityView.model_validate(row)


@router.get("/returns", operation_id="getPortfolioReturns")
async def get_returns(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    response: Response,
    currency: Currency = "USD",
) -> ReturnsView:
    now = datetime.now(UTC)
    store = SqlRateStore(session)
    holdings = await session.scalars(manual_holdings(owner))
    activity = await session.scalars(
        select(InvestmentActivity)
        .where(InvestmentActivity.owner_id == owner)
        .order_by(InvestmentActivity.occurred_on.desc(), InvestmentActivity.id)
    )
    positions = []
    records = [ActivityView.model_validate(row) for row in activity]
    missing_fx = []
    gains: list[Decimal | None] = []
    disposed: list[Decimal | None] = []
    dividends: list[Decimal | None] = []
    contributions: list[Decimal | None] = []
    with localcontext() as context:
        context.prec = 100
        for row in holdings:
            holding = HoldingView.model_validate(row)
            quote = (
                await store.latest(holding.currency, currency, now)
                if holding.currency != currency
                else None
            )
            rate = Decimal(1) if holding.currency == currency else quote.rate if quote else None
            basis = holding.acquisition_cost * rate if rate is not None else None
            value = holding.market_value
            market = value * rate if value is not None and rate is not None else None
            price_status: Literal["current", "stale", "missing"] = "missing"
            if holding.price_as_of is not None:
                price_status = "stale" if now - holding.price_as_of > PRICE_MAX_AGE else "current"
            positions.append(
                PositionValuation(
                    holding_id=holding.id,
                    instrument_key=holding.instrument_key,
                    price_as_of=holding.price_as_of,
                    price_status=price_status,
                    market_value=market,
                    cost_basis=basis,
                    unrealized_gain=market - basis
                    if market is not None and basis is not None
                    else None,
                )
            )

        for record in records:
            cutoff = min(now, datetime.combine(record.occurred_on, datetime.max.time(), UTC))
            quote = (
                await store.latest(record.currency, currency, cutoff)
                if record.currency != currency
                else None
            )
            rate = Decimal(1) if record.currency == currency else quote.rate if quote else None
            if rate is None:
                missing_fx.append(record.id)
            if record.disposed_cost is not None:
                gains.append((record.amount - record.disposed_cost) * rate if rate else None)
                disposed.append(record.disposed_cost * rate if rate else None)
            else:
                amounts = dividends if record.kind == "dividend" else contributions
                amounts.append(record.amount * rate if rate else None)

        basis = subtotal([position.cost_basis for position in positions])
        unrealized = subtotal([position.unrealized_gain for position in positions])
        realized = subtotal(gains)
        dividend_total = subtotal(dividends)
        simple_gain = subtotal([unrealized, realized, dividend_total])
        invested = subtotal([basis, subtotal(disposed)])
        response.headers.update(PRIVATE)
        return ReturnsView(
            currency=currency,
            positions=positions,
            activity=records,
            cost_basis=basis,
            market_value=subtotal([position.market_value for position in positions]),
            unrealized_gain=unrealized,
            realized_gain=realized,
            dividends=dividend_total,
            contributions=subtotal(contributions),
            simple_gain=simple_gain,
            simple_return_percent=(
                (simple_gain * 100 / invested).quantize(Decimal("0.01"))
                if simple_gain is not None and invested
                else None
            ),
            missing_activity_fx=missing_fx,
        )
