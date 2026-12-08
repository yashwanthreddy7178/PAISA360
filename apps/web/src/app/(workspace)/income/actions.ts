"use server";

import { refresh } from "next/cache";
import { financeRequest } from "../../../lib/finance-api";
import {
  type ActionResult,
  isId,
  parsePayroll,
  parseReceipt,
  resultFor,
} from "./income-edit";

// Arguments arrive from the browser, so each action validates them again. The API
// authenticates the session, checks the account and the deduction arithmetic.

export async function recordPayroll(input: unknown): Promise<ActionResult> {
  const parsed = parsePayroll(input);
  if (!parsed.ok)
    return { ok: false, reason: "invalid", errors: parsed.errors };
  const pay = parsed.value;
  const response = await financeRequest("payroll", {
    method: "POST",
    body: JSON.stringify({
      account_id: pay.accountId,
      period_start: pay.periodStart,
      period_end: pay.periodEnd,
      expected_on: pay.expectedOn,
      gross: pay.gross,
      deductions: pay.deductions,
      net: pay.net,
    }),
  });
  const result = resultFor(response?.status ?? null);
  // Re-render the page with fresh data in the same response.
  if (result.ok) refresh();
  return result;
}

export async function recordReceipt(
  id: unknown,
  input: unknown,
): Promise<ActionResult> {
  if (!isId(id)) return { ok: false, reason: "missing" };
  const parsed = parseReceipt(input, new Date().toISOString().slice(0, 10));
  if (!parsed.ok)
    return { ok: false, reason: "invalid", errors: parsed.errors };
  const response = await financeRequest(`payroll/${id}/receipt`, {
    method: "PUT",
    body: JSON.stringify({ received_on: parsed.value.receivedOn }),
  });
  if (response?.status === 409) {
    return {
      ok: false,
      reason: "invalid",
      errors: {
        receivedOn:
          "This pay was already recorded as received on another date.",
      },
    };
  }
  if (response?.status === 422) {
    return {
      ok: false,
      reason: "invalid",
      errors: {
        receivedOn:
          "Choose a date on or after the account was opened. An archived account takes no new pay.",
      },
    };
  }
  const result = resultFor(response?.status ?? null);
  if (result.ok) refresh();
  return result;
}
