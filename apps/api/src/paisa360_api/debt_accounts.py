from bisect import bisect_right
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from enum import StrEnum
from operator import attrgetter

from paisa360_api.modules.accounts.domain.entities import Currency


class AccrualBasis(StrEnum):
    DAILY_SIMPLE = "daily_simple"
    MONTHLY = "monthly"


def validate_amount(amount: Decimal, field: str) -> None:
    if not isinstance(amount, Decimal) or not amount.is_finite() or amount < 0:
        raise ValueError(f"{field} must be a finite, nonnegative Decimal")


@dataclass(frozen=True)
class EffectiveRate:
    effective_from: date
    annual_rate: Decimal

    def __post_init__(self) -> None:
        validate_amount(self.annual_rate, "annual_rate")


@dataclass(frozen=True)
class DebtAccount:
    """Forecast inputs for a debt denominated in its contractual currency."""

    name: str
    currency: Currency
    original_principal: Decimal
    lender_balance: Decimal
    balance_as_of: date
    first_due_on: date
    accrual_basis: AccrualBasis
    rates: tuple[EffectiveRate, ...] = ()
    minimum_payment: Decimal | None = None
    emi: Decimal | None = None
    installment_fee: Decimal = Decimal(0)
    estimated_balance: Decimal | None = None
    term_months: int | None = None

    def __post_init__(self) -> None:
        if not self.name.strip():
            raise ValueError("name is required")
        if self.currency not in ("USD", "INR"):
            raise ValueError("unsupported contractual currency")
        if not isinstance(self.accrual_basis, AccrualBasis):
            raise TypeError("unsupported accrual basis")
        if self.first_due_on <= self.balance_as_of:
            raise ValueError("first due date must follow the balance date")
        if self.term_months is not None and (
            type(self.term_months) is not int or self.term_months < 1
        ):
            raise ValueError("term_months must be a positive integer")
        validate_amount(self.original_principal, "original_principal")
        validate_amount(self.lender_balance, "lender_balance")
        validate_amount(self.installment_fee, "installment_fee")
        for field in ("minimum_payment", "emi", "estimated_balance"):
            amount = getattr(self, field)
            if amount is not None:
                validate_amount(amount, field)
        rates = tuple(sorted(self.rates, key=attrgetter("effective_from")))
        if len({rate.effective_from for rate in rates}) != len(rates):
            raise ValueError("APR history has duplicate effective dates")
        object.__setattr__(self, "rates", rates)

    def annual_rate_on(self, day: date) -> Decimal | None:
        index = bisect_right(self.rates, day, key=lambda rate: rate.effective_from)
        return self.rates[index - 1].annual_rate if index else None

    @property
    def contractual_payment(self) -> Decimal | None:
        return self.minimum_payment if self.emi is None else self.emi
