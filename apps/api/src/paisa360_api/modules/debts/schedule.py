from calendar import monthrange
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from paisa360_api.decimals import DecimalText
from paisa360_api.modules.debts.debt_account import DebtAccount, validate_amount
from paisa360_api.modules.debts.interest import (
    DEFAULT_ROUNDING,
    InterestRounding,
    calculate_interest,
)


@dataclass(frozen=True)
class Installment:
    due_on: date
    payment: DecimalText
    interest_paid: DecimalText
    fees_paid: DecimalText
    principal_paid: DecimalText
    remaining_balance: DecimalText
    unpaid_interest: DecimalText


def monthly_due_date(first_due_on: date, offset: int) -> date:
    year, month = divmod(calendar_month(first_due_on) + offset, 12)
    month += 1
    return date(year, month, min(first_due_on.day, monthrange(year, month)[1]))


def calendar_month(day: date) -> int:
    return day.year * 12 + day.month - 1


def allocate_installment(
    due_on: date,
    balance: Decimal,
    interest: Decimal,
    fee: Decimal,
    available: Decimal,
) -> Installment:
    fees_paid = min(fee, available)
    interest_paid = min(interest, available - fees_paid)
    principal_paid = min(balance, available - fees_paid - interest_paid)
    return Installment(
        due_on=due_on,
        payment=fees_paid + interest_paid + principal_paid,
        interest_paid=interest_paid,
        fees_paid=fees_paid,
        principal_paid=principal_paid,
        remaining_balance=balance - principal_paid + interest - interest_paid + fee - fees_paid,
        unpaid_interest=interest - interest_paid,
    )


def amortize(
    debt: DebtAccount,
    months: int,
    extra_principal: Decimal = Decimal(0),
    rounding: InterestRounding = DEFAULT_ROUNDING,
) -> tuple[Installment, ...]:
    """Project monthly installments starting at the lender-reported balance.

    Fees are paid first, then interest, then principal. Unpaid charges are
    capitalized for subsequent installments. Extra funds are applied to the
    remaining principal after charges are covered.
    """
    validate_amount(extra_principal, "extra_principal")
    if months < 1:
        raise ValueError("months must be positive")
    balance = debt.lender_balance
    if balance == 0:
        return ()
    payment = debt.contractual_payment
    term = debt.term_months
    if payment is None:
        if term is None or any(rate.annual_rate for rate in debt.rates):
            raise ValueError("Missing minimum payment or EMI")
        payment = rounding(balance / term) + debt.installment_fee

    start = debt.balance_as_of
    installments = []
    for offset in range(months):
        due_on = monthly_due_date(debt.first_due_on, offset)
        interest = calculate_interest(debt, balance, start, due_on, rounding)
        available = payment + extra_principal
        if term is not None and offset + 1 == term:
            total_due = balance + interest + debt.installment_fee
            if abs(total_due - available) <= rounding.places * term:
                available = total_due
        row = allocate_installment(due_on, balance, interest, debt.installment_fee, available)
        installments.append(row)
        balance = row.remaining_balance
        start = due_on
        if balance == 0:
            break
    return tuple(installments)


def statement_difference(installment: Installment, reported_balance: Decimal) -> Decimal:
    validate_amount(reported_balance, "reported_balance")
    return installment.remaining_balance - reported_balance
