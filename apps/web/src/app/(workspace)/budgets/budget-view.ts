// Rules for the Budgets page. It imports only plain modules by their .ts path, so the
// server and the web tests load the same code.
import type { components } from "@paisa360/api-client";
import {
  compareDecimal,
  negateDecimal,
  percentage,
  sumDecimals,
} from "../../../lib/decimal.ts";

export type BudgetActual = components["schemas"]["BudgetActual"];
export type BudgetStatus = "over" | "near" | "within";

/** Share of the available amount at which a category is close to its limit. */
const NEAR = "80";

/**
 * One category's month. `variance` from the API is what is left: the planned amount
 * plus any rollover from last month, minus spending.
 */
export function categoryProgress(budget: BudgetActual) {
  const available = sumDecimals([budget.planned, budget.carried]);
  const used = percentage(budget.actual, available, 0);
  const status: BudgetStatus =
    compareDecimal(budget.variance, "0") < 0
      ? "over"
      : used !== null && compareDecimal(used, NEAR) >= 0
        ? "near"
        : "within";
  return {
    available,
    used,
    status,
    over: status === "over" ? negateDecimal(budget.variance) : null,
  };
}

/** Planned, carried, spent and remaining for each currency, in its own currency. */
export function budgetTotals(budgets: BudgetActual[]) {
  return (["USD", "INR"] as const)
    .map((currency) => {
      const group = budgets.filter((budget) => budget.currency === currency);
      return {
        currency,
        count: group.length,
        planned: sumDecimals(["0", ...group.map(({ planned }) => planned)]),
        carried: sumDecimals(["0", ...group.map(({ carried }) => carried)]),
        spent: sumDecimals(["0", ...group.map(({ actual }) => actual)]),
        remaining: sumDecimals(["0", ...group.map(({ variance }) => variance)]),
      };
    })
    .filter(({ count }) => count > 0);
}

/** Categories over or close to their limit, the most used first. */
export function needsReview(budgets: BudgetActual[]) {
  return budgets
    .map((budget) => ({ budget, ...categoryProgress(budget) }))
    .filter(({ status }) => status !== "within")
    .sort((a, b) =>
      a.status !== b.status
        ? a.status === "over"
          ? -1
          : 1
        : compareDecimal(b.used ?? "0", a.used ?? "0"),
    );
}

/** A progress bar's fill, from 0 to 100. */
export function barValue(used: string | null) {
  return used === null ? 0 : Math.min(100, Math.max(0, Number(used)));
}
