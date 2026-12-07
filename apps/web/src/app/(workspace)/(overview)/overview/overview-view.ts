// Rules for the Overview page. No runtime imports, so the server and the web tests load
// the same code.
import type { components } from "@paisa360/api-client";

export type Dashboard = components["schemas"]["Dashboard"];
export type NetWorth = components["schemas"]["NetWorth"];
export type BalanceLine = components["schemas"]["BalanceLine"];
export type MonthlyActivity = components["schemas"]["MonthlyActivity"];
export type Currency = Dashboard["report"]["currency"];

export const CURRENCIES: Currency[] = ["USD", "INR"];
const decimalPattern = /^(-?)([0-9]+)(?:\.([0-9]+))?$/;

export function readCurrency(
  params: Record<string, string | string[] | undefined>,
): Currency {
  return params.currency === "INR" ? "INR" : "USD";
}

// Exact decimal arithmetic on the API's decimal strings. Amounts are never rounded.
function parts(value: string) {
  const match = decimalPattern.exec(value);
  if (!match) throw new Error(`Not a decimal amount: ${value}`);
  return {
    negative: match[1] === "-",
    whole: match[2],
    fraction: match[3] ?? "",
  };
}

const ZERO = BigInt(0);

export function sumDecimals(values: string[]) {
  const parsed = values.map(parts);
  const scale = Math.max(0, ...parsed.map(({ fraction }) => fraction.length));
  let total = ZERO;
  for (const { negative, whole, fraction } of parsed) {
    const units = BigInt(whole + fraction.padEnd(scale, "0"));
    total += negative ? -units : units;
  }
  const negative = total < ZERO;
  const digits = (negative ? -total : total)
    .toString()
    .padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const fraction = scale ? `.${digits.slice(digits.length - scale)}` : "";
  return `${negative ? "-" : ""}${whole}${fraction}`;
}

export function subtractDecimal(left: string, right: string) {
  const { negative, whole, fraction } = parts(right);
  const opposite = `${negative ? "" : "-"}${whole}${fraction ? `.${fraction}` : ""}`;
  return sumDecimals([left, opposite]);
}

/** Income minus spending for the month so far, or null when either is unavailable. */
export function savings(report: Dashboard["report"]) {
  return report.income !== null && report.expenses !== null
    ? subtractDecimal(report.income, report.expenses)
    : null;
}

/**
 * Accounts that keep net worth incomplete: no balance, no exchange rate, or a type
 * that is neither an asset nor a liability.
 */
export function incompleteAccounts(netWorth: NetWorth) {
  return netWorth.accounts
    .filter(
      (line) =>
        line.valued_amount === null ||
        (line.kind !== "asset" && line.kind !== "liability"),
    )
    .map(({ name }) => name);
}

/** Each currency's accounts in their own currency: assets minus liabilities. */
export function countryTotals(lines: BalanceLine[]) {
  return [
    { country: "United States", currency: "USD" as const },
    { country: "India", currency: "INR" as const },
  ]
    .map(({ country, currency }) => {
      const group = lines.filter((line) => line.currency === currency);
      const counted = group.filter(
        (line) =>
          line.amount !== null &&
          (line.kind === "asset" || line.kind === "liability"),
      );
      return {
        country,
        currency,
        accounts: group.length,
        uncounted: group.length - counted.length,
        total: counted.length
          ? sumDecimals(
              counted.map(({ amount, kind }) =>
                kind === "liability"
                  ? subtractDecimal("0", amount as string)
                  : (amount as string),
              ),
            )
          : null,
      };
    })
    .filter(({ accounts }) => accounts > 0);
}

function monthStart(today: string, back: number) {
  const [year, month] = today.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 - back, 1));
  return date.toISOString().slice(0, 10);
}

/** The first day of the oldest month in the 12-month chart. */
export function chartStart(today: string) {
  return monthStart(today, 11);
}

const shortMonth = new Intl.DateTimeFormat("en-US", {
  month: "short",
  timeZone: "UTC",
});
const longMonth = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/**
 * Net cash flow (income minus spending) for each of the last 12 months, in the
 * reporting currency's own accounts. A month without activity is zero.
 */
export function cashFlow(
  summary: MonthlyActivity[],
  currency: Currency,
  today: string,
) {
  return Array.from({ length: 12 }, (_, index) => {
    const first = monthStart(today, 11 - index);
    const month = first.slice(0, 7);
    const row = summary.find(
      (item) => item.month === month && item.currency === currency,
    );
    const date = new Date(`${first}T00:00:00Z`);
    return {
      month,
      short: shortMonth.format(date),
      label: longMonth.format(date),
      net: row ? subtractDecimal(row.income, row.expenses) : "0",
    };
  });
}

/** Currencies with activity in the chart period that the chart leaves out. */
export function otherCurrencies(
  summary: MonthlyActivity[],
  currency: Currency,
) {
  return [
    ...new Set(
      summary.map((row) => row.currency).filter((other) => other !== currency),
    ),
  ];
}

/** Bar heights as a share of the largest month, for the decorative chart. */
export function barHeights(values: string[]) {
  const sizes = values.map((value) => Math.abs(Number(value)));
  const largest = Math.max(...sizes);
  return sizes.map((size) => (largest > 0 ? (size / largest) * 100 : 0));
}
