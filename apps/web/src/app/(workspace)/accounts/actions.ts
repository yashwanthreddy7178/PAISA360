"use server";

import { refresh } from "next/cache";
import { financeRequest } from "../../../lib/finance-api";
import {
  type ActionResult,
  isAccountId,
  parseManualAccount,
  parseName,
  resultFor,
  todayUtc,
} from "./account-view";

// Arguments arrive from the browser, so each action validates them again. The API
// authenticates the session and enforces ownership.
async function send(
  path: string,
  method: "POST" | "PATCH",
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

export async function createManualAccount(
  input: unknown,
): Promise<ActionResult> {
  const parsed = parseManualAccount(input, todayUtc());
  if (!parsed.ok)
    return { ok: false, reason: "invalid", errors: parsed.errors };
  const { name, kind, currency, openingBalance, openedOn } = parsed.input;
  return send("manual-accounts", "POST", {
    name,
    kind,
    currency,
    opening_balance: openingBalance,
    opened_on: openedOn,
  });
}

export async function renameManualAccount(
  id: unknown,
  name: unknown,
): Promise<ActionResult> {
  if (!isAccountId(id)) return { ok: false, reason: "missing" };
  const parsed = parseName(name);
  if (!parsed.ok)
    return { ok: false, reason: "invalid", errors: parsed.errors };
  return send(`manual-accounts/${id}`, "PATCH", { name: parsed.name });
}

export async function archiveManualAccount(id: unknown): Promise<ActionResult> {
  if (!isAccountId(id)) return { ok: false, reason: "missing" };
  return send(`manual-accounts/${id}`, "PATCH", { archived: true });
}
