from datetime import date
from decimal import Decimal
from unittest import TestCase
from uuid import UUID

from fastapi import Request
from fastapi.testclient import TestClient

from paisa360_api.dependencies import ApiDependencies
from paisa360_api.main import create_app
from paisa360_api.modules.debts.debt_account import AccrualBasis
from paisa360_api.modules.debts.scenarios import (
    DebtInput,
    RateInput,
    ScenarioInput,
    forecast_scenario,
)


class DebtScenarioTests(TestCase):
    scenario = ScenarioInput(
        debts=[
            DebtInput(
                name="Synthetic INR loan",
                currency="INR",
                original_principal="10000",
                lender_balance="10000",
                balance_as_of=date(2026, 1, 1),
                first_due_on=date(2026, 2, 1),
                accrual_basis=AccrualBasis.MONTHLY,
                rates=[RateInput(effective_from=date(2026, 1, 1), annual_rate="0.12")],
                minimum_payment="1000",
            ),
        ],
        months=24,
        monthly_income="150",
        monthly_non_debt_expenses="100",
        inr_per_usd="80",
    )

    def test_fx_income_rate_and_payment_sensitivity(self) -> None:
        base = forecast_scenario(self.scenario)
        faster = forecast_scenario(self.scenario.model_copy(update={"inr_per_usd": "100"}))
        higher_rate = forecast_scenario(
            self.scenario.model_copy(update={"annual_rate_adjustment": "0.12"})
        )
        less_income = forecast_scenario(self.scenario.model_copy(update={"monthly_income": "110"}))
        extra_payment = forecast_scenario(
            self.scenario.model_copy(update={"monthly_payment_adjustment": "25"})
        )
        self.assertEqual(base.monthly_budget, 50)
        self.assertEqual(faster.avalanche.projection.payoff_on, date(2026, 4, 1))
        self.assertEqual(base.avalanche.totals[0].principal, 10000)
        self.assertGreater(
            higher_rate.avalanche.totals[0].interest, base.avalanche.totals[0].interest
        )
        self.assertIsNone(less_income.avalanche.projection.payoff_on)
        self.assertEqual(extra_payment.monthly_budget, 75)
        rows = base.avalanche.projection.installments
        self.assertEqual(
            base.avalanche.totals[0].payment, sum(row.installment.payment for row in rows)
        )
        self.assertEqual(base.avalanche.projection.payoff_on, rows[-1].installment.due_on)
        self.assertEqual(base.avalanche_interest_savings_usd, Decimal(0))

    def test_api_requires_owner_and_serializes_decimal_strings(self) -> None:
        async def resolve_owner(request: Request) -> UUID | None:
            if request.headers.get("authorization") == "Bearer synthetic":
                return UUID(int=1)
            return None

        app = create_app(dependencies=ApiDependencies(resolve_owner=resolve_owner))
        data = self.scenario.model_dump(mode="json")
        with TestClient(app) as client:
            path = "/api/v1/debts/scenarios"
            self.assertEqual(client.post(path, json=data).status_code, 401)
            headers = {"Authorization": "Bearer synthetic"}
            response = client.post(path, json=data, headers=headers)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers["Cache-Control"], "no-store")
            self.assertEqual(response.json()["monthly_budget"], "50")
            self.assertEqual(
                response.json()["avalanche"]["projection"]["installments"][0]["installment"][
                    "payment"
                ],
                "4000.00",
            )
            response = client.post(path, json={**data, "months": 23}, headers=headers)
            self.assertEqual(response.status_code, 422)
