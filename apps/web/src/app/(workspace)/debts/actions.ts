"use server";

import type { components } from "@paisa360/api-client";
import { financeRequest } from "../finance/finance-api";

export async function forecastDebt(
  data: components["schemas"]["ScenarioInput"],
) {
  const response = await financeRequest("debts/scenarios", {
    method: "POST",
    body: JSON.stringify(data),
  });
  if (response?.ok) {
    return {
      result:
        (await response.json()) as components["schemas"]["ScenarioResult"],
    };
  }
  if (response?.status === 422) {
    return {
      error: "Check the amounts, dates, rate history, and forecast length.",
    };
  }
  if (response?.status === 401) {
    return { error: "Sign in again to calculate a forecast." };
  }
  return { error: "The forecast is temporarily unavailable." };
}
