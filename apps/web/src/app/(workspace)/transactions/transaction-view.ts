// Rules for the Transactions page. No runtime imports, so the server, the browser and
// the web tests all load the same code.
import type { components } from "@paisa360/api-client";

export type Transaction = components["schemas"]["ListedTransaction"];
export type MonthlyActivity = components["schemas"]["MonthlyActivity"];
export type Category = components["schemas"]["CategoryView"];
type SearchParams = Record<string, string | string[] | undefined>;

export type Filters = {
  month: string;
  account: string;
  category: string;
  after: string;
};

export const PAGE_SIZE = 50;
const monthPattern = /^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/;
const idPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function single(value: string | string[] | undefined) {
  return typeof value === "string" ? value : "";
}

/** The latest month with income or spending, or the current month if there is none. */
export function defaultMonth(months: MonthlyActivity[], today: string) {
  return (
    months.reduce(
      (latest, { month }) => (month > latest ? month : latest),
      "",
    ) || today.slice(0, 7)
  );
}

/** Filters from the URL. Values the API would reject fall back to no filter. */
export function readFilters(
  params: SearchParams,
  fallbackMonth: string,
): Filters {
  const month = single(params.month);
  const pick = (value: string) => (idPattern.test(value) ? value : "");
  return {
    month: monthPattern.test(month) ? month : fallbackMonth,
    account: pick(single(params.account)),
    category: pick(single(params.category)),
    after: pick(single(params.after)),
  };
}

function apiFilters(filters: Filters) {
  const query = new URLSearchParams({ month: filters.month });
  if (filters.account) query.set("account_id", filters.account);
  if (filters.category) query.set("category_id", filters.category);
  return query;
}

export function transactionQuery(filters: Filters) {
  const query = apiFilters(filters);
  query.set("limit", String(PAGE_SIZE));
  if (filters.after) query.set("after", filters.after);
  return query.toString();
}

export function summaryQuery(filters: Filters) {
  return apiFilters(filters).toString();
}

/** A link to this page with the same filters, starting after `after` when given. */
export function pageLink(filters: Filters, after = "") {
  const query = new URLSearchParams({ month: filters.month });
  if (filters.account) query.set("account", filters.account);
  if (filters.category) query.set("category", filters.category);
  if (after) query.set("after", after);
  return `/transactions?${query}`;
}

const monthFormat = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const dayFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function monthLabel(month: string) {
  return monthFormat.format(new Date(`${month}-01T00:00:00Z`));
}

export function dayLabel(date: string) {
  return dayFormat.format(new Date(`${date}T00:00:00Z`));
}

/** Months with activity, plus the selected and current months, newest first. */
export function monthOptions(
  months: MonthlyActivity[],
  selected: string,
  today: string,
) {
  return (
    [
      ...new Set([
        ...months.map(({ month }) => month),
        selected,
        today.slice(0, 7),
      ]),
    ]
      // YYYY-MM strings sort by date when compared as text.
      .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
      .map((month) => ({ month, label: monthLabel(month) }))
  );
}

function negate(amount: string) {
  if (/^-?0(?:\.0*)?$/.test(amount)) return amount.replace(/^-/, "");
  return amount.startsWith("-") ? amount.slice(1) : `-${amount}`;
}

/**
 * Amounts are stored without sign and the kind says which way money moved. Spending
 * shows as negative and income as positive. A refund is spending with a negative
 * amount, so it shows as positive. Transfers have no sign.
 */
export function signedAmount(transaction: Transaction) {
  return transaction.kind === "expense"
    ? negate(transaction.amount)
    : transaction.amount;
}

export function describe(
  transaction: Transaction,
  accounts: Map<string, string>,
  categories: Map<string, string>,
) {
  const transfer = transaction.kind === "transfer";
  return {
    title: transaction.merchant ?? (transfer ? "Transfer" : "Transaction"),
    category: transfer
      ? "Transfer"
      : transaction.split
        ? "Split across categories"
        : ((transaction.category_id &&
            categories.get(transaction.category_id)) ??
          "Uncategorized"),
    account: accounts.get(transaction.account_id) ?? "Unknown account",
    positive: !signedAmount(transaction).startsWith("-") && !transfer,
  };
}
