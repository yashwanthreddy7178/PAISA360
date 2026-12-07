// Rules for the Income page. It imports only plain modules by their .ts path, so the
// server and the web tests load the same code.
import type { components } from "@paisa360/api-client";
import { sumDecimals } from "../../../lib/decimal.ts";

export type Payroll = components["schemas"]["PayrollView"];
export type PayStatus = "received" | "overdue" | "expected";

export function payStatus(entry: Payroll, today: string): PayStatus {
  if (entry.received_on) return "received";
  return entry.expected_on < today ? "overdue" : "expected";
}

export function deductions(entry: Payroll) {
  return sumDecimals(["0", ...entry.deductions.map(({ amount }) => amount)]);
}

/**
 * For each currency: net pay received this month, net pay not yet received, and the
 * next expected payment.
 */
export function incomeTotals(entries: Payroll[], today: string) {
  const month = today.slice(0, 7);
  return (["USD", "INR"] as const)
    .map((currency) => {
      const group = entries.filter((entry) => entry.currency === currency);
      const pending = group
        .filter((entry) => !entry.received_on)
        .sort((a, b) => (a.expected_on < b.expected_on ? -1 : 1));
      return {
        currency,
        count: group.length,
        received: sumDecimals([
          "0",
          ...group
            .filter((entry) => entry.received_on?.startsWith(month))
            .map(({ net }) => net),
        ]),
        pending: sumDecimals(["0", ...pending.map(({ net }) => net)]),
        next:
          pending.find((entry) => entry.expected_on >= today) ??
          pending[0] ??
          null,
      };
    })
    .filter(({ count }) => count > 0);
}
