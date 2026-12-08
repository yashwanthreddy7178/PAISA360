from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from paisa360_api.modules.debts.debt_account import AccrualBasis, DebtAccount, validate_amount


class MissingAnnualRate(ValueError):
    def __init__(self, day: date) -> None:
        self.day = day
        super().__init__(f"Missing APR for {day.isoformat()}")


@dataclass(frozen=True)
class InterestRounding:
    places: Decimal = Decimal("0.01")
    mode: str = ROUND_HALF_UP

    def __call__(self, amount: Decimal) -> Decimal:
        return amount.quantize(self.places, rounding=self.mode)


DEFAULT_ROUNDING = InterestRounding()


def calculate_interest(
    debt: DebtAccount,
    principal: Decimal,
    start: date,
    end: date,
    rounding: InterestRounding = DEFAULT_ROUNDING,
) -> Decimal:
    """Accrue over [start, end) and round once, at the installment boundary.

    Daily simple uses actual days over 365. Monthly uses APR/12 for the
    installment period and weights each effective rate by its days in that period.
    """
    validate_amount(principal, "principal")
    days = (end - start).days
    if days <= 0:
        raise ValueError("interest period must end after it starts")
    if principal == 0:
        return rounding(principal)
    rate = debt.annual_rate_on(start)
    if rate is None:
        raise MissingAnnualRate(start)
    weighted_rate = Decimal(0)
    cursor = start
    for change in debt.rates:
        if start < change.effective_from < end:
            weighted_rate += rate * (change.effective_from - cursor).days
            cursor = change.effective_from
            rate = change.annual_rate
    weighted_rate += rate * (end - cursor).days
    denominator = 365 if debt.accrual_basis == AccrualBasis.DAILY_SIMPLE else 12 * days
    return rounding(principal * weighted_rate / denominator)
