"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { financeRequest } from "../../../lib/finance-api";
import {
  type ActionResult,
  isId,
  parseAcceptance,
  resultFor,
} from "./suggestion-edit";

export async function createBill(form: FormData) {
  const response = await financeRequest("bills", {
    method: "POST",
    body: JSON.stringify({
      name: form.get("name"),
      amount: String(form.get("amount") ?? "").trim(),
      currency: form.get("currency"),
      first_due_on: form.get("first_due_on"),
      recurrence: form.get("recurrence"),
      time_zone: String(form.get("time_zone") ?? "").trim(),
      reminder_days: Number(form.get("reminder_days")),
      reminders_enabled: form.has("reminders_enabled"),
    }),
  });
  redirect(response?.ok ? "/bills" : "/bills?error=create");
}

export async function markBillPaid(id: string, date: string) {
  const response = await financeRequest(
    `bills/${encodeURIComponent(id)}/occurrences/${encodeURIComponent(date)}/paid`,
    { method: "PUT" },
  );
  redirect(response?.ok ? "/bills" : "/bills?error=paid");
}

export async function setBillReminders(id: string, enabled: boolean) {
  const response = await financeRequest(
    `bills/${encodeURIComponent(id)}/reminders?enabled=${enabled}`,
    { method: "PUT" },
  );
  redirect(response?.ok ? "/bills" : "/bills?error=preference");
}

/**
 * Track a suggested expense as a bill. The API saves the bill and the decision
 * together, so a failure leaves the suggestion in the list.
 */
export async function acceptSuggestion(
  input: unknown,
  currency: unknown,
): Promise<ActionResult> {
  // Arguments arrive from the browser, so they're validated again; the API checks the
  // suggestion itself, its currency and the time zone.
  const parsed = parseAcceptance(
    input,
    typeof currency === "string" ? currency : "",
  );
  if (!parsed.ok)
    return { ok: false, reason: "invalid", errors: parsed.errors };
  const { accountId, merchant, bill } = parsed.value;
  const response = await financeRequest("recurring-expenses/accept", {
    method: "POST",
    body: JSON.stringify({
      account_id: accountId,
      merchant,
      bill: {
        name: bill.name,
        amount: bill.amount,
        currency: bill.currency,
        first_due_on: bill.firstDueOn,
        recurrence: bill.recurrence,
        time_zone: bill.timeZone,
        reminder_days: bill.reminderDays,
        reminders_enabled: bill.remindersEnabled,
      },
    }),
  });
  if (response?.status === 409) {
    return {
      ok: false,
      reason: "invalid",
      errors: { name: "This expense is already tracked as a bill." },
    };
  }
  if (response?.status === 422) {
    return {
      ok: false,
      reason: "invalid",
      errors: { timeZone: "Check the time zone, such as America/Phoenix." },
    };
  }
  const result = resultFor(response?.status ?? null);
  if (result.ok) refresh();
  return result;
}

/** Stop suggesting an expense. */
export async function dismissSuggestion(
  accountId: unknown,
  merchant: unknown,
): Promise<ActionResult> {
  if (!isId(accountId) || typeof merchant !== "string" || !merchant.trim()) {
    return { ok: false, reason: "invalid" };
  }
  const response = await financeRequest("recurring-expenses/decision", {
    method: "PUT",
    body: JSON.stringify({
      account_id: accountId,
      merchant: merchant.trim(),
      dismissed: true,
    }),
  });
  const result = resultFor(response?.status ?? null);
  if (result.ok) refresh();
  return result;
}
