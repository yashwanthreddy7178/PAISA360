// Rules for recording, categorizing and splitting transactions. Only `.ts` imports, so
// the browser, the server actions and the web tests all load the same code.
import {
  compareDecimal,
  subtractDecimal,
  sumDecimals,
} from "../../../lib/decimal.ts";
import type { Category, Transaction } from "./transaction-view.ts";

export type Kind = "income" | "expense";
export type NewTransaction = {
  accountId: string;
  kind: Kind;
  merchant: string;
  effectiveDate: string;
  amount: string;
  categoryId: string | null;
};
export type NewCategory = { name: string; kind: Kind };
export type NewRule = {
  merchant: string;
  categoryId: string;
  effectiveFrom: string;
  priority: number;
};
export type SplitLine = { categoryId: string; amount: string };
export type FieldErrors = Record<string, string>;
export type ActionFailure = "invalid" | "session" | "missing" | "unavailable";
export type ActionResult =
  { ok: true } | { ok: false; reason: ActionFailure; errors?: FieldErrors };
type Parsed<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors };

// The API's own limits.
const NAME_LIMIT = 200;
const PRIORITY_LIMIT = 10000;
export const SPLIT_LIMIT = 50;
const amountPattern = /^-?(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const idPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const failureMessages: Record<ActionFailure, string> = {
  invalid: "Check the highlighted fields and try again.",
  session: "Your session has ended. Sign in again, then retry.",
  missing: "This transaction or category no longer exists. Reload the page.",
  unavailable:
    "Transactions are unavailable right now, so nothing was saved. Try again.",
};

export function isId(value: unknown): value is string {
  return typeof value === "string" && idPattern.test(value);
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function validDate(value: string) {
  if (!datePattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function nameError(value: string, what: string) {
  if (!value) return `Enter ${what}.`;
  if (value.length > NAME_LIMIT)
    return `Use ${NAME_LIMIT} characters or fewer.`;
  return null;
}

function kindOf(value: unknown): Kind | null {
  return value === "income" || value === "expense" ? value : null;
}

/** The category must exist in the list given and match the kind, when a list is given. */
function categoryError(
  categoryId: string,
  kind: Kind | null,
  categories: Category[] | null,
) {
  if (!isId(categoryId)) return "Choose a category.";
  if (!categories) return null;
  const category = categories.find(({ id }) => id === categoryId);
  if (!category) return "Choose a category.";
  if (kind && category.kind !== kind) {
    return `Choose ${kind === "income" ? "an income" : "a spending"} category.`;
  }
  return null;
}

function result<T>(errors: FieldErrors, value: () => T): Parsed<T> {
  return Object.keys(errors).length > 0
    ? { ok: false, errors }
    : { ok: true, value: value() };
}

/** A posted income or expense on a manual account. `today` is a UTC date. */
export function parseTransaction(
  input: unknown,
  today: string,
  categories: Category[] | null = null,
): Parsed<NewTransaction> {
  const raw = record(input);
  const errors: FieldErrors = {};
  const accountId = text(raw.accountId);
  if (!isId(accountId)) errors.accountId = "Choose an account.";
  const kind = kindOf(raw.kind);
  if (!kind) errors.kind = "Choose income or spending.";
  const merchant = text(raw.merchant);
  const merchantProblem = nameError(merchant, "a merchant or description");
  if (merchantProblem) errors.merchant = merchantProblem;
  const effectiveDate = text(raw.effectiveDate);
  if (!validDate(effectiveDate)) errors.effectiveDate = "Enter a date.";
  else if (effectiveDate > today) {
    errors.effectiveDate = "Record a transaction once it has posted.";
  }
  const amount = text(raw.amount);
  if (
    !amountPattern.test(amount) ||
    amount.startsWith("-") ||
    !/[1-9]/.test(amount)
  ) {
    errors.amount =
      "Enter a positive amount, such as 42.50, with up to 8 decimal places.";
  }
  const categoryId = text(raw.categoryId) || null;
  if (categoryId) {
    const problem = categoryError(categoryId, kind, categories);
    if (problem) errors.categoryId = problem;
  }
  return result(errors, () => ({
    accountId,
    kind: kind as Kind,
    merchant,
    effectiveDate,
    amount,
    categoryId,
  }));
}

export function parseCategory(input: unknown): Parsed<NewCategory> {
  const raw = record(input);
  const errors: FieldErrors = {};
  const name = text(raw.name);
  const nameProblem = nameError(name, "a category name");
  if (nameProblem) errors.name = nameProblem;
  const kind = kindOf(raw.kind);
  if (!kind) errors.kind = "Choose income or spending.";
  return result(errors, () => ({ name, kind: kind as Kind }));
}

/** A rule that files a merchant's transactions under a category from a date on. */
export function parseRule(
  input: unknown,
  categories: Category[] | null = null,
): Parsed<NewRule> {
  const raw = record(input);
  const errors: FieldErrors = {};
  const merchant = text(raw.merchant);
  const merchantProblem = nameError(merchant, "the merchant name");
  if (merchantProblem) errors.merchant = merchantProblem;
  const categoryId = text(raw.categoryId);
  const categoryProblem = categoryError(categoryId, null, categories);
  if (categoryProblem) errors.categoryId = categoryProblem;
  const effectiveFrom = text(raw.effectiveFrom);
  if (!validDate(effectiveFrom)) errors.effectiveFrom = "Enter a date.";
  const priorityText =
    typeof raw.priority === "number"
      ? String(raw.priority)
      : text(raw.priority);
  const priority = /^\d{1,5}$/.test(priorityText) ? Number(priorityText) : -1;
  if (priority < 0 || priority > PRIORITY_LIMIT) {
    errors.priority = `Enter a whole number from 0 to ${PRIORITY_LIMIT}.`;
  }
  return result(errors, () => ({
    merchant,
    categoryId,
    effectiveFrom,
    priority,
  }));
}

/** Validate a new category for one transaction. An empty choice clears it. */
export function parseCategoryChoice(
  value: unknown,
  transaction: Pick<Transaction, "kind">,
  categories: Category[] | null = null,
): Parsed<string | null> {
  const categoryId = text(value) || null;
  if (categoryId === null) return { ok: true, value: null };
  const kind = kindOf(transaction.kind);
  const problem = kind
    ? categoryError(categoryId, kind, categories)
    : "Transfers have no category.";
  return problem
    ? { ok: false, errors: { categoryId: problem } }
    : { ok: true, value: categoryId };
}

/** Transfers and zero amounts can't be split. */
export function canSplit(transaction: Pick<Transaction, "kind" | "amount">) {
  return (
    transaction.kind !== "transfer" &&
    amountPattern.test(transaction.amount) &&
    /[1-9]/.test(transaction.amount)
  );
}

/**
 * What is left to allocate, as an exact decimal, or null while an amount isn't a
 * number yet. Blank lines count as nothing.
 */
export function remainingToSplit(lines: SplitLine[], total: string) {
  const amounts = lines.map(({ amount }) => amount.trim()).filter(Boolean);
  if (
    !amountPattern.test(total) ||
    amounts.some((a) => !amountPattern.test(a))
  ) {
    return null;
  }
  return subtractDecimal(total, sumDecimals(["0", ...amounts]));
}

/**
 * Allocations the API accepts: two or more, each in a category of the transaction's
 * kind, with the transaction's sign, adding up exactly to its amount.
 */
export function parseSplit(
  input: unknown,
  transaction: Pick<Transaction, "kind" | "amount">,
  categories: Category[] | null = null,
): Parsed<SplitLine[]> {
  const rows: unknown[] = Array.isArray(input) ? input : [];
  // Blank lines are ignored. Errors keep each line's position in the form.
  const entries = rows
    .map((row, index) => ({
      index,
      categoryId: text(record(row).categoryId),
      amount: text(record(row).amount),
    }))
    .filter(({ categoryId, amount }) => categoryId || amount);
  const lines = entries.map(({ categoryId, amount }) => ({
    categoryId,
    amount,
  }));
  const errors: FieldErrors = {};
  if (!canSplit(transaction)) {
    return { ok: false, errors: { split: "This transaction can't be split." } };
  }
  if (lines.length < 2 || lines.length > SPLIT_LIMIT) {
    errors.split = `Split the amount across 2 to ${SPLIT_LIMIT} categories.`;
  }
  const kind = kindOf(transaction.kind);
  const negative = transaction.amount.startsWith("-");
  const seen = new Set<string>();
  entries.forEach(({ categoryId, amount, index }) => {
    const problem = categoryError(categoryId, kind, categories);
    if (problem) errors[`category-${index}`] = problem;
    else if (seen.has(categoryId)) {
      errors[`category-${index}`] = "Use each category once.";
    }
    seen.add(categoryId);
    if (
      !amountPattern.test(amount) ||
      !/[1-9]/.test(amount) ||
      amount.startsWith("-") !== negative
    ) {
      errors[`amount-${index}`] = negative
        ? "Enter a negative amount, as the refund is."
        : "Enter a positive amount.";
    }
  });
  if (!errors.split && Object.keys(errors).length === 0) {
    const remaining = remainingToSplit(lines, transaction.amount);
    if (remaining === null || compareDecimal(remaining, "0") !== 0) {
      errors.split = "The allocations must add up to the transaction amount.";
    }
  }
  return result(errors, () => lines);
}

/** Map the API's answer to a save. `null` means the API couldn't be reached. */
export function resultFor(status: number | null): ActionResult {
  if (status !== null && status >= 200 && status < 300) return { ok: true };
  if (status === 401) return { ok: false, reason: "session" };
  if (status === 404) return { ok: false, reason: "missing" };
  if (status === 400 || status === 409 || status === 422) {
    return { ok: false, reason: "invalid" };
  }
  return { ok: false, reason: "unavailable" };
}
