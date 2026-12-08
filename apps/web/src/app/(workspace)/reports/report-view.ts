// Rules for the Reports page. It imports only plain modules by their .ts path, so the
// server and the web tests load the same code.
import type { components } from "@paisa360/api-client";
import {
  compareDecimal,
  percentage,
  subtractDecimal,
  sumDecimals,
} from "../../../lib/decimal.ts";

export type Report = components["schemas"]["Report"];

/** Income minus spending, or null when an exchange rate is missing. */
export function netCashFlow(report: Report) {
  return report.income !== null && report.expenses !== null
    ? subtractDecimal(report.income, report.expenses)
    : null;
}

/** Net cash flow as a share of income, to one decimal place. Null without income. */
export function savingsRate(report: Report) {
  const net = netCashFlow(report);
  return net !== null && report.income !== null
    ? percentage(net, report.income, 1)
    : null;
}

/**
 * Spending per category in the report currency, largest first. A category with
 * spending in both currencies is added up; it is unavailable if either amount lacks
 * an exchange rate.
 */
export function spendingByCategory(report: Report) {
  const categories = new Map<
    string,
    { name: string; amount: string | null; share: string | null }
  >();
  for (const item of report.categories) {
    if (item.kind !== "expense") continue;
    const key = item.category_id ?? "uncategorized";
    const current = categories.get(key);
    const amounts = [current?.amount ?? "0", item.valued_amount];
    categories.set(key, {
      name: item.category ?? "Uncategorized",
      amount:
        (current && current.amount === null) || item.valued_amount === null
          ? null
          : sumDecimals(amounts as string[]),
      share: null,
    });
  }
  return [...categories.values()]
    .map((entry) => ({
      ...entry,
      share:
        entry.amount !== null && report.expenses !== null
          ? percentage(entry.amount, report.expenses, 0)
          : null,
    }))
    .sort((a, b) =>
      a.amount === null
        ? 1
        : b.amount === null
          ? -1
          : compareDecimal(b.amount, a.amount),
    );
}

/** The month has nothing to report: no activity and no accounts. */
export function isEmpty(report: Report) {
  return (
    report.categories.length === 0 &&
    report.closing_net_worth.accounts.length === 0
  );
}
