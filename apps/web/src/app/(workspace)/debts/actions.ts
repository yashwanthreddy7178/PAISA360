"use server";

import type { components } from "@paisa360/api-client";
import { refresh } from "next/cache";
import { financeRequest } from "../../../lib/finance-api";
import {
  type ActionResult,
  isDebtId,
  parseDebt,
  parseDebtChanges,
  parseRateChange,
  percentToRate,
  resultFor,
  todayUtc,
} from "./debt-view";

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

// Arguments arrive from the browser, so each action validates them again. The API
// authenticates the session, enforces ownership and checks the linked account.
async function send(
  path: string,
  method: "POST" | "PATCH" | "PUT",
  body: Record<string, unknown>,
): Promise<ActionResult> {
  const response = await financeRequest(path, {
    method,
    body: JSON.stringify(body),
  });
  const result = resultFor(response?.status ?? null);
  // Re-render the page with fresh data in the same response.
  if (result.ok) refresh();
  return result;
}

export async function createDebt(input: unknown): Promise<ActionResult> {
  const parsed = parseDebt(input, todayUtc());
  if (!parsed.ok)
    return { ok: false, reason: "invalid", errors: parsed.errors };
  const debt = parsed.input;
  return send("debts", "POST", {
    name: debt.name,
    currency: debt.currency,
    original_principal: debt.originalPrincipal,
    minimum_payment: debt.minimumPayment,
    term_months: debt.termMonths,
    originated_on: debt.originatedOn,
    annual_rate: percentToRate(debt.annualRatePercent),
    account_id: debt.accountId,
  });
}

export async function updateDebt(
  id: unknown,
  changes: unknown,
): Promise<ActionResult> {
  if (!isDebtId(id)) return { ok: false, reason: "missing" };
  const parsed = parseDebtChanges(changes);
  if (!parsed.ok)
    return { ok: false, reason: "invalid", errors: parsed.errors };
  return send(`debts/${id}`, "PATCH", {
    name: parsed.changes.name,
    minimum_payment: parsed.changes.minimumPayment,
  });
}

export async function setDebtClosed(
  id: unknown,
  closed: unknown,
): Promise<ActionResult> {
  if (!isDebtId(id)) return { ok: false, reason: "missing" };
  if (typeof closed !== "boolean") return { ok: false, reason: "invalid" };
  return send(`debts/${id}`, "PATCH", { closed });
}

export async function recordDebtRate(
  id: unknown,
  originatedOn: unknown,
  input: unknown,
): Promise<ActionResult> {
  if (!isDebtId(id)) return { ok: false, reason: "missing" };
  // The start date only sharpens the message; the API checks it against the debt.
  const start = typeof originatedOn === "string" ? originatedOn : "";
  const parsed = parseRateChange(input, start);
  if (!parsed.ok)
    return { ok: false, reason: "invalid", errors: parsed.errors };
  return send(`debts/${id}/rates`, "PUT", {
    effective_from: parsed.input.effectiveFrom,
    annual_rate: percentToRate(parsed.input.annualRatePercent),
  });
}
