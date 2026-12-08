from collections import defaultdict
from datetime import UTC, datetime
from decimal import Decimal, localcontext
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Response
from pydantic import BaseModel

from paisa360_api.api_types import PRIVATE
from paisa360_api.decimals import DecimalText
from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.modules.fx.rate_store import SqlRateStore
from paisa360_api.modules.fx.rates import Rate
from paisa360_api.modules.investments.holdings import HoldingView, manual_holdings
from paisa360_api.modules.ledger.domain.entities import Currency
from paisa360_api.persistence.models import Holding

router = APIRouter(prefix="/portfolio")


class AllocationGroup(BaseModel):
    name: str
    value: DecimalText
    percentage: DecimalText


class ValuationSource(BaseModel):
    holding_id: UUID
    price_source: Literal["manual"]
    price_as_of: datetime
    fx_source: str | None = None
    fx_as_of: datetime | None = None


class PortfolioAllocation(BaseModel):
    currency: Currency
    status: Literal["complete", "incomplete", "empty", "zero_value"]
    missing_prices: list[UUID]
    missing_fx: list[UUID]
    sources: list[ValuationSource]
    by_asset_class: list[AllocationGroup]
    by_country: list[AllocationGroup]
    by_currency: list[AllocationGroup]


@router.get("/allocation", operation_id="getPortfolioAllocation")
async def get_portfolio_allocation(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    response: Response,
    currency: Currency = "USD",
) -> PortfolioAllocation:
    now = datetime.now(UTC)
    store = SqlRateStore(session)
    quotes: dict[Currency, Rate | None] = {}
    rows = await session.scalars(manual_holdings(owner).order_by(Holding.id))
    holdings = [HoldingView.model_validate(row) for row in rows]
    result = PortfolioAllocation(
        currency=currency,
        status="empty",
        missing_prices=[],
        missing_fx=[],
        sources=[],
        by_asset_class=[],
        by_country=[],
        by_currency=[],
    )
    response.headers.update(PRIVATE)
    groups: tuple[dict[str, Decimal], ...] = tuple(defaultdict(Decimal) for _ in range(3))
    with localcontext() as context:
        context.prec = 100
        for holding in holdings:
            value = holding.market_value
            if value is None or holding.price_as_of is None:
                result.missing_prices.append(holding.id)
                continue
            source = ValuationSource(
                holding_id=holding.id,
                price_source="manual",
                price_as_of=holding.price_as_of,
            )
            if holding.currency != currency:
                if holding.currency not in quotes:
                    quotes[holding.currency] = await store.latest(holding.currency, currency, now)
                quote = quotes[holding.currency]
                if quote is None:
                    result.missing_fx.append(holding.id)
                    continue
                value *= quote.rate
                source.fx_source = quote.source
                source.fx_as_of = quote.effective_at
            result.sources.append(source)
            for totals, name in zip(
                groups, (holding.asset_class, holding.country, holding.currency), strict=True
            ):
                totals[name] += value

        if result.missing_prices or result.missing_fx:
            result.status = "incomplete"
        elif holdings:
            total = sum(groups[0].values(), Decimal(0))
            result.status = "complete" if total else "zero_value"
            if total:
                for totals, output in zip(
                    groups,
                    (result.by_asset_class, result.by_country, result.by_currency),
                    strict=True,
                ):
                    cumulative = previous = Decimal(0)
                    for name, value in sorted(totals.items()):
                        cumulative += value
                        rounded = (cumulative * 100 / total).quantize(Decimal("0.01"))
                        output.append(
                            AllocationGroup(name=name, value=value, percentage=rounded - previous)
                        )
                        previous = rounded
    return result
