"use server";

import type { components } from "@paisa360/api-client";
import { refresh } from "next/cache";
import { financeRequest, readFinance } from "../../../lib/finance-api";
import {
  type ActionResult,
  type SplitLine,
  isId,
  parseCategory,
  parseCategoryChoice,
  parseRule,
  parseSplit,
  parseTransaction,
  resultFor,
} from "./transaction-edit";

// Arguments arrive from the browser, so each action validates them again. The API
// authenticates the session, enforces ownership and checks kinds, dates and sums.
async function send(
  path: string,
  method: "POST" | "PUT",
  body: Record<string, unknown>,
): Promise<ActionResult> {
  const response = await financeRequest(path, {
    method,
    body: JSON.stringify(body),
  });
  const result = resultFor(response?.status ?? null);
  // Re-render the page, with its filters and cursor, in the same response.
  if (result.ok) refresh();
  return result;
}

const today = () => new Date().toISOString().slice(0, 10);

export async function recordTransaction(input: unknown): Promise<ActionResult> {
  const parsed = parseTransaction(input, today());
  if (!parsed.ok)
    return { ok: false, reason: "invalid", errors: parsed.errors };
  const { accountId, kind, merchant, effectiveDate, amount, categoryId } =
    parsed.value;
  return send("transactions", "POST", {
    account_id: accountId,
    kind,
    merchant,
    effective_date: effectiveDate,
    amount,
    category_id: categoryId,
  });
}

export async function createCategory(input: unknown): Promise<ActionResult> {
  const parsed = parseCategory(input);
  if (!parsed.ok)
    return { ok: false, reason: "invalid", errors: parsed.errors };
  const response = await financeRequest("categories", {
    method: "POST",
    body: JSON.stringify(parsed.value),
  });
  if (response?.status === 409) {
    return {
      ok: false,
      reason: "invalid",
      errors: { name: "You already have a category with this name." },
    };
  }
  const result = resultFor(response?.status ?? null);
  if (result.ok) refresh();
  return result;
}

export async function createRule(input: unknown): Promise<ActionResult> {
  const parsed = parseRule(input);
  if (!parsed.ok)
    return { ok: false, reason: "invalid", errors: parsed.errors };
  const { merchant, categoryId, effectiveFrom, priority } = parsed.value;
  return send("category-rules", "POST", {
    merchant,
    category_id: categoryId,
    effective_from: effectiveFrom,
    priority,
  });
}

export async function setCategory(
  id: unknown,
  kind: unknown,
  categoryId: unknown,
): Promise<ActionResult> {
  if (!isId(id)) return { ok: false, reason: "missing" };
  if (kind !== "income" && kind !== "expense") {
    return { ok: false, reason: "invalid" };
  }
  const parsed = parseCategoryChoice(categoryId, { kind });
  if (!parsed.ok)
    return { ok: false, reason: "invalid", errors: parsed.errors };
  return send(`transactions/${id}/category`, "PUT", {
    category_id: parsed.value,
  });
}

/** The current allocations, or null if they can't be read. */
export async function readSplit(id: unknown): Promise<SplitLine[] | null> {
  if (!isId(id)) return null;
  const body = await readFinance<components["schemas"]["Allocations"]>(
    `transactions/${id}/splits`,
  );
  return (
    body?.allocations.map(({ category_id, amount }) => ({
      categoryId: category_id,
      amount,
    })) ?? null
  );
}

export async function saveSplit(
  id: unknown,
  transaction: unknown,
  lines: unknown,
): Promise<ActionResult> {
  if (!isId(id)) return { ok: false, reason: "missing" };
  const { kind, amount } = (
    typeof transaction === "object" && transaction !== null ? transaction : {}
  ) as { kind?: unknown; amount?: unknown };
  if ((kind !== "income" && kind !== "expense") || typeof amount !== "string") {
    return { ok: false, reason: "invalid" };
  }
  // An empty list clears the split; the API checks the sum against the stored amount.
  if (Array.isArray(lines) && lines.length === 0) {
    return send(`transactions/${id}/splits`, "PUT", { allocations: [] });
  }
  const parsed = parseSplit(lines, { kind, amount });
  if (!parsed.ok)
    return { ok: false, reason: "invalid", errors: parsed.errors };
  return send(`transactions/${id}/splits`, "PUT", {
    allocations: parsed.value.map(({ categoryId, amount: value }) => ({
      category_id: categoryId,
      amount: value,
    })),
  });
}
