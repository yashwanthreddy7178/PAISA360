from dataclasses import dataclass
from datetime import date
from decimal import ROUND_DOWN, Decimal
from typing import Literal

from paisa360_api.modules.debts.debt_account import DebtAccount, validate_amount
from paisa360_api.modules.debts.interest import MissingAnnualRate, calculate_interest
from paisa360_api.modules.debts.schedule import (
    Installment,
    allocate_installment,
    calendar_month,
    monthly_due_date,
)

type Strategy = Literal["avalanche", "snowball"]


@dataclass(frozen=True)
class DebtInstallment:
    debt_index: int
    installment: Installment


@dataclass(frozen=True)
class StrategyProjection:
    installments: tuple[DebtInstallment, ...]
    warnings: tuple[str, ...]
    payoff_on: date | None


@dataclass(frozen=True)
class _Due:
    index: int
    date: date
    balance: Decimal
    interest: Decimal
    fee: Decimal
    minimum: Decimal
    apr: Decimal
    fx: Decimal

    @property
    def total(self) -> Decimal:
        return self.balance + self.interest + self.fee

    @property
    def balance_after_minimum(self) -> Decimal:
        return self.total - self.minimum


def project_strategy(
    debts: tuple[DebtAccount, ...],
    strategy: Strategy,
    monthly_budget: Decimal,
    inr_per_usd: Decimal | None,
    months: int,
) -> StrategyProjection:
    """Apply a fixed USD monthly budget to debts in their contractual currencies."""
    validate_amount(monthly_budget, "monthly_budget")
    if inr_per_usd is not None:
        validate_amount(inr_per_usd, "inr_per_usd")
        if inr_per_usd == 0:
            raise ValueError("inr_per_usd must be positive")
    if months < 1:
        raise ValueError("months must be positive")
    balances = [debt.lender_balance for debt in debts]
    if not any(balances):
        return StrategyProjection((), (), None)
    first_month = min(calendar_month(debt.first_due_on) for debt in debts if debt.lender_balance)
    starts = [debt.balance_as_of for debt in debts]
    rows: list[DebtInstallment] = []
    warnings: list[str] = []
    for offset in range(months):
        dues = []
        for index, debt in enumerate(debts):
            debt_offset = first_month + offset - calendar_month(debt.first_due_on)
            if balances[index] == 0 or debt_offset < 0:
                continue
            due_on = monthly_due_date(debt.first_due_on, debt_offset)
            minimum = debt.contractual_payment
            fx = Decimal(1) if debt.currency == "USD" else inr_per_usd
            apr = debt.annual_rate_on(due_on)
            if minimum is None:
                warnings.append(f"{debt.name}: missing minimum payment or EMI")
            if fx is None:
                warnings.append(f"{debt.name}: missing INR/USD exchange rate")
            try:
                interest = calculate_interest(debt, balances[index], starts[index], due_on)
            except MissingAnnualRate as error:
                warnings.append(f"{debt.name}: {error}")
                continue
            if minimum is not None and fx is not None and apr is not None:
                total = balances[index] + interest + debt.installment_fee
                dues.append(
                    _Due(
                        index,
                        due_on,
                        balances[index],
                        interest,
                        debt.installment_fee,
                        min(minimum, total),
                        apr,
                        fx,
                    )
                )
        if warnings:
            break
        minimums = sum((due.minimum / due.fx for due in dues), Decimal(0))
        if minimums > monthly_budget:
            warnings.append(f"Insufficient budget for minimum payments in month {offset + 1}")
            break
        extra = monthly_budget - minimums
        payments = {due.index: due.minimum for due in dues}
        ranked = sorted(
            dues,
            key=lambda due: (
                -due.apr if strategy == "avalanche" else due.balance_after_minimum / due.fx,
                due.index,
            ),
        )
        for due in ranked:
            affordable = (max(extra, Decimal(0)) * due.fx).quantize(
                Decimal("0.01"), rounding=ROUND_DOWN
            )
            additional = min(due.balance_after_minimum, affordable)
            payments[due.index] += additional
            extra -= additional / due.fx
        for due in sorted(dues, key=lambda due: (due.date, due.index)):
            row = allocate_installment(
                due.date, due.balance, due.interest, due.fee, payments[due.index]
            )
            rows.append(DebtInstallment(due.index, row))
            balances[due.index] = row.remaining_balance
            starts[due.index] = due.date
            if row.remaining_balance > due.balance:
                warnings.append(f"{debts[due.index].name}: negative amortization on {due.date}")
        if not any(balances):
            return StrategyProjection(
                tuple(rows), tuple(warnings), max(row.installment.due_on for row in rows)
            )
        if warnings:
            break
    if any(balances) and not warnings:
        warnings.append("Balances remain at the end of the forecast")
    return StrategyProjection(tuple(rows), tuple(warnings), None)
