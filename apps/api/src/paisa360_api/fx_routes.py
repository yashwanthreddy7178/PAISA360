from datetime import UTC, datetime
from decimal import Decimal

from fastapi import APIRouter, HTTPException

from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.fx import ManualRateProvider, Rate, RateResult, refresh_rate
from paisa360_api.modules.accounts.domain.money import Currency
from paisa360_api.persistence.fx import SqlRateStore
from paisa360_api.schemas import DecimalString
from paisa360_api.transaction_management import Input

router = APIRouter(prefix="/fx-rates")


class ManualRate(Input):
    base_currency: Currency
    quote_currency: Currency
    rate: DecimalString
    effective_at: datetime


@router.post("/manual", operation_id="recordManualFxRate")
async def record_manual_rate(
    data: ManualRate, owner: AuthenticatedOwner, session: FinancialSession
) -> RateResult:
    try:
        rate = Rate(
            data.base_currency,
            data.quote_currency,
            Decimal(data.rate),
            "manual",
            data.effective_at,
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    now = datetime.now(UTC)
    if rate.effective_at > now:
        raise HTTPException(status_code=422, detail="An FX effective timestamp cannot be future.")
    try:
        return await refresh_rate(
            ManualRateProvider((rate,)),
            SqlRateStore(session),
            rate.base_currency,
            rate.quote_currency,
            now,
        )
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
