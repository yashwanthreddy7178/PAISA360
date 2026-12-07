from dataclasses import dataclass, replace
from datetime import date
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, HTTPException, Response
from pydantic import Field

from paisa360_api.debt_accounts import AccrualBasis, DebtAccount, EffectiveRate
from paisa360_api.debt_schedule import monthly_due_date
from paisa360_api.debt_strategies import StrategyProjection, project_strategy
from paisa360_api.decimals import DecimalText
from paisa360_api.dependencies import AuthenticatedOwner
from paisa360_api.errors import problem_responses
from paisa360_api.manual_accounts import Amount
from paisa360_api.modules.accounts.domain.entities import Currency
from paisa360_api.transaction_management import Input

router = APIRouter(prefix="/debts")


class RateInput(Input):
    effective_from: date
    annual_rate: Amount


class DebtInput(Input):
    name: Annotated[str, Field(min_length=1, max_length=120)]
    currency: Currency
    original_principal: Amount
    lender_balance: Amount
    balance_as_of: date
    first_due_on: date
    accrual_basis: AccrualBasis
    rates: Annotated[list[RateInput], Field(max_length=120)] = Field(default_factory=list)
    minimum_payment: Amount | None = None
    emi: Amount | None = None
    installment_fee: Amount = "0"

    def account(self) -> DebtAccount:
        return DebtAccount(
            name=self.name.strip(),
            currency=self.currency,
            original_principal=Decimal(self.original_principal),
            lender_balance=Decimal(self.lender_balance),
            balance_as_of=self.balance_as_of,
            first_due_on=self.first_due_on,
            accrual_basis=self.accrual_basis,
            rates=tuple(
                EffectiveRate(rate.effective_from, Decimal(rate.annual_rate)) for rate in self.rates
            ),
            minimum_payment=(
                None if self.minimum_payment is None else Decimal(self.minimum_payment)
            ),
            emi=None if self.emi is None else Decimal(self.emi),
            installment_fee=Decimal(self.installment_fee),
        )


class ScenarioInput(Input):
    debts: Annotated[list[DebtInput], Field(min_length=1, max_length=30)]
    months: Annotated[int, Field(ge=24, le=96, strict=True)]
    monthly_income: Amount
    monthly_non_debt_expenses: Amount
    monthly_payment_adjustment: Amount = "0"
    annual_rate_adjustment: Amount = "0"
    inr_per_usd: Amount | None = None


@dataclass(frozen=True)
class Totals:
    currency: Currency
    payment: DecimalText
    interest: DecimalText
    fees: DecimalText
    principal: DecimalText


@dataclass(frozen=True)
class Forecast:
    projection: StrategyProjection
    totals: tuple[Totals, ...]


@dataclass(frozen=True)
class ScenarioResult:
    assumptions: ScenarioInput
    monthly_budget: DecimalText
    avalanche: Forecast
    snowball: Forecast
    avalanche_interest_savings_usd: DecimalText | None


def summarize(projection: StrategyProjection, debts: tuple[DebtAccount, ...]) -> Forecast:
    totals = []
    for currency in sorted({debt.currency for debt in debts}):
        rows = [
            row.installment
            for row in projection.installments
            if debts[row.debt_index].currency == currency
        ]
        totals.append(
            Totals(
                currency,
                sum((row.payment for row in rows), Decimal(0)),
                sum((row.interest_paid for row in rows), Decimal(0)),
                sum((row.fees_paid for row in rows), Decimal(0)),
                sum((row.principal_paid for row in rows), Decimal(0)),
            )
        )
    return Forecast(projection, tuple(totals))


def forecast_scenario(data: ScenarioInput) -> ScenarioResult:
    income = Decimal(data.monthly_income)
    expenses = Decimal(data.monthly_non_debt_expenses)
    if min(income, expenses) < 0:
        raise ValueError("Income and expenses must be nonnegative")
    budget = max(Decimal(0), income - expenses + Decimal(data.monthly_payment_adjustment))
    fx = None if data.inr_per_usd is None else Decimal(data.inr_per_usd)
    adjustment = Decimal(data.annual_rate_adjustment)
    debts = tuple(item.account() for item in data.debts)
    for debt in debts:
        monthly_due_date(debt.first_due_on, data.months - 1)
    if adjustment:
        debts = tuple(
            replace(
                debt,
                rates=tuple(
                    replace(rate, annual_rate=rate.annual_rate + adjustment) for rate in debt.rates
                ),
            )
            for debt in debts
        )
    avalanche = summarize(project_strategy(debts, "avalanche", budget, fx, data.months), debts)
    snowball = summarize(project_strategy(debts, "snowball", budget, fx, data.months), debts)
    savings = None
    if avalanche.projection.payoff_on and snowball.projection.payoff_on:
        savings = sum(
            (
                (other.interest - preferred.interest)
                / (fx if preferred.currency == "INR" and fx is not None else Decimal(1))
                for preferred, other in zip(avalanche.totals, snowball.totals, strict=True)
            ),
            Decimal(0),
        ).quantize(Decimal("0.01"))
    return ScenarioResult(data, budget, avalanche, snowball, savings)


@router.post(
    "/scenarios", operation_id="forecastDebtScenario", responses=problem_responses(401, 422)
)
def debt_scenario(
    _owner: AuthenticatedOwner, data: ScenarioInput, response: Response
) -> ScenarioResult:
    response.headers["Cache-Control"] = "no-store"
    try:
        return forecast_scenario(data)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
