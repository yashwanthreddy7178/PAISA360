"use server";

import { refresh } from "next/cache";
import { financeRequest } from "../../../lib/finance-api";
import { type ActionResult, parseBudget, resultFor } from "./budget-edit";

/**
 * Set a category's target for a month. The API updates an existing target for the same
 * category, month and currency, so this both adds and changes budgets.
 */
export async function setBudget(input: unknown): Promise<ActionResult> {
  // Arguments arrive from the browser, so they're validated again. The API checks that
  // the category is the owner's spending category.
  const parsed = parseBudget(input);
  if (!parsed.ok)
    return { ok: false, reason: "invalid", errors: parsed.errors };
  const { categoryId, month, currency, planned, rollover } = parsed.value;
  const response = await financeRequest("budgets", {
    method: "PUT",
    body: JSON.stringify({
      category_id: categoryId,
      month: `${month}-01`,
      currency,
      planned,
      rollover,
    }),
  });
  if (response?.status === 422) {
    return {
      ok: false,
      reason: "invalid",
      errors: { categoryId: "Budgets are set for spending categories only." },
    };
  }
  const result = resultFor(response?.status ?? null);
  // Re-render the page, with the month in its URL, in the same response.
  if (result.ok) refresh();
  return result;
}
