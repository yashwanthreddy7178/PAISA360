from dataclasses import replace
from datetime import date
from decimal import Decimal
from unittest import TestCase

from paisa360_api.modules.debts.debt_account import AccrualBasis, DebtAccount, EffectiveRate
from paisa360_api.modules.debts.interest import MissingAnnualRate, calculate_interest
from paisa360_api.modules.debts.schedule import amortize, statement_difference
from paisa360_api.modules.debts.strategies import project_strategy


class DebtAccountTests(TestCase):
    account = DebtAccount(
        name="Synthetic education loan",
        currency="INR",
        original_principal=Decimal(1000),
        lender_balance=Decimal(900),
        balance_as_of=date(2026, 1, 1),
        first_due_on=date(2026, 2, 1),
        accrual_basis=AccrualBasis.MONTHLY,
        emi=Decimal(100),
    )

    def test_estimate_does_not_change_lender_balance(self) -> None:
        debt = replace(self.account, estimated_balance=Decimal(890))
        self.assertEqual(debt.lender_balance, Decimal(900))
        self.assertEqual(debt.estimated_balance, Decimal(890))
        self.assertEqual(debt.contractual_payment, Decimal(100))

    def test_invalid_principal_term_and_due_date(self) -> None:
        with self.assertRaises(ValueError):
            replace(self.account, original_principal=Decimal(-1))
        with self.assertRaises(ValueError):
            replace(self.account, term_months=0)
        with self.assertRaises(ValueError):
            replace(self.account, first_due_on=self.account.balance_as_of)

    def test_rate_history_distinguishes_missing_zero_and_variable_apr(self) -> None:
        first = EffectiveRate(date(2026, 2, 1), Decimal(0))
        second = EffectiveRate(date(2026, 3, 1), Decimal("0.06"))
        debt = replace(self.account, rates=(second, first))
        self.assertEqual(debt.rates, (first, second))
        self.assertIsNone(debt.annual_rate_on(date(2026, 1, 31)))
        self.assertEqual(debt.annual_rate_on(date(2026, 2, 28)), Decimal(0))
        self.assertEqual(debt.annual_rate_on(date(2026, 3, 1)), Decimal("0.06"))
        with self.assertRaises(ValueError):
            replace(self.account, rates=(first, first))

    def test_interest_across_effective_rate_change(self) -> None:
        start = date(2026, 1, 1)
        end = date(2026, 1, 31)
        rates = (
            EffectiveRate(start, Decimal(0)),
            EffectiveRate(date(2026, 1, 16), Decimal("0.12")),
            EffectiveRate(end, Decimal("0.24")),
        )
        monthly = replace(self.account, rates=rates)
        daily = replace(monthly, accrual_basis=AccrualBasis.DAILY_SIMPLE)
        self.assertEqual(calculate_interest(monthly, Decimal(1000), start, end), Decimal(5))
        self.assertEqual(calculate_interest(daily, Decimal(1000), start, end), Decimal("4.93"))
        self.assertEqual(calculate_interest(monthly, Decimal(1000), start, date(2026, 1, 16)), 0)

    def test_interest_rejects_missing_apr_at_start(self) -> None:
        with self.assertRaises(MissingAnnualRate):
            calculate_interest(
                self.account, Decimal(1000), self.account.balance_as_of, self.account.first_due_on
            )

    def test_zero_rate_final_installment_and_extra_principal(self) -> None:
        debt = replace(
            self.account,
            lender_balance=Decimal(100),
            emi=None,
            term_months=3,
            rates=(EffectiveRate(self.account.balance_as_of, Decimal(0)),),
            installment_fee=Decimal(1),
        )
        schedule = amortize(debt, 3)
        self.assertEqual(
            [row.payment for row in schedule],
            [Decimal("34.33"), Decimal("34.33"), Decimal("34.34")],
        )
        self.assertEqual(schedule[-1].remaining_balance, 0)
        self.assertEqual(statement_difference(schedule[0], Decimal(67)), Decimal("-0.33"))
        self.assertEqual(debt.lender_balance, 100)
        self.assertEqual(len(amortize(debt, 3, Decimal(20))), 2)

    def test_unpaid_interest_is_reported_and_capitalized(self) -> None:
        debt = replace(
            self.account,
            emi=Decimal(1),
            rates=(EffectiveRate(self.account.balance_as_of, Decimal("0.12")),),
        )
        row = amortize(debt, 1)[0]
        self.assertEqual(row.unpaid_interest, 8)
        self.assertEqual(row.remaining_balance, 908)

    def test_minimums_first_then_strategy_and_freed_capacity(self) -> None:
        smaller = replace(
            self.account,
            lender_balance=Decimal(30),
            emi=Decimal(10),
            currency="USD",
            rates=(EffectiveRate(self.account.balance_as_of, Decimal(0)),),
        )
        larger = replace(
            smaller,
            lender_balance=Decimal(100),
            rates=(EffectiveRate(smaller.balance_as_of, Decimal("0.12")),),
        )
        avalanche = project_strategy((smaller, larger), "avalanche", Decimal(40), None, 2)
        snowball = project_strategy((smaller, larger), "snowball", Decimal(40), None, 2)
        self.assertEqual(
            [row.installment.payment for row in avalanche.installments], [10, 30, 10, 30]
        )
        self.assertEqual([row.installment.payment for row in snowball.installments], [30, 10, 40])

    def test_projection_stops_for_missing_fx_or_insufficient_minimums(self) -> None:
        debt = replace(self.account, rates=(EffectiveRate(self.account.balance_as_of, Decimal(0)),))
        missing_fx = project_strategy((debt,), "snowball", Decimal(1), None, 2)
        short_budget = project_strategy((debt,), "avalanche", Decimal(1), Decimal(80), 2)
        self.assertIn("exchange rate", missing_fx.warnings[0])
        self.assertIn("Insufficient budget", short_budget.warnings[0])
        self.assertIsNone(short_budget.payoff_on)

    def test_staggered_due_dates_use_separate_calendar_month_budgets(self) -> None:
        first = replace(
            self.account,
            name="First debt",
            currency="USD",
            lender_balance=Decimal(25),
            emi=Decimal(25),
            rates=(EffectiveRate(self.account.balance_as_of, Decimal(0)),),
        )
        second = replace(first, name="Second debt", first_due_on=date(2026, 3, 15))
        projection = project_strategy((first, second), "avalanche", Decimal(25), None, 2)
        self.assertEqual(projection.warnings, ())
        self.assertEqual(
            [row.installment.due_on for row in projection.installments],
            [date(2026, 2, 1), date(2026, 3, 15)],
        )
        self.assertEqual(projection.payoff_on, date(2026, 3, 15))
