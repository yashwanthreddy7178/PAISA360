// Rules shared by the Debts page and its server actions. Only `.ts` imports, so the
// browser, the server and the web tests all load the same code.
import type { components } from "@paisa360/api-client";
import { shiftDecimal, trimDecimal } from "../../../lib/decimal.ts";

export type StoredDebt = components["schemas"]["StoredDebt"];
type AccountSummary = components["schemas"]["AccountSummary"];
type Currency = StoredDebt["currency"];

export type DebtInput = {
  name: string;
  currency: Currency;
  originalPrincipal: string;
  minimumPayment: string;
  termMonths: number;
  originatedOn: string;
  annualRatePercent: string;
  accountId: string | null;
};
export type DebtChanges = { name: string; minimumPayment: string };
export type RateInput = { effectiveFrom: string; annualRatePercent: string };
export type FieldErrors = Partial<
  Record<keyof DebtInput | keyof RateInput, string>
>;
export type ActionFailure = "invalid" | "session" | "missing" | "unavailable";
export type ActionResult =
  { ok: true } | { ok: false; reason: ActionFailure; errors?: FieldErrors };

/** What a stored debt fills in on the payoff forecast. */
export type ForecastPrefill = {
  id: string;
  name: string;
  currency: Currency;
  originalPrincipal: string;
  minimumPayment: string;
  rates: string;
  lenderBalance: string;
  balanceDate: string;
};

// The API's own limits for stored debts.
const NAME_LIMIT = 120;
const TERM_LIMIT = 600;
const amountPattern = /^(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?$/;
// A percentage with up to six decimals is a rate with up to eight, within numeric(12,8).
const percentPattern = /^(?:0|[1-9][0-9]{0,5})(?:\.[0-9]{1,6})?$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const idPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const failureMessages: Record<ActionFailure, string> = {
  invalid: "Check the highlighted fields and try again.",
  session: "Your session has ended. Sign in again, then retry.",
  missing: "This debt no longer exists. Reload the page.",
  unavailable:
    "Debts are unavailable right now, so nothing was saved. Try again.",
};

export function todayUtc(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function isDebtId(value: unknown): value is string {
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
  return !Number.isNaN(parsed.getTime()) && todayUtc(parsed) === value;
}

function nameError(name: string) {
  if (!name) return "Enter a name for the debt.";
  if (name.length > NAME_LIMIT) return `Use ${NAME_LIMIT} characters or fewer.`;
  return null;
}

function minimumError(minimum: string) {
  return amountPattern.test(minimum)
    ? null
    : "Enter the minimum payment, such as 250.00. Use 0 if there is none.";
}

function percentError(percent: string) {
  return percentPattern.test(percent)
    ? null
    : "Enter the annual rate as a percentage, such as 9.5.";
}

/** "9.5" percent as the API's rate, "0.095". */
export function percentToRate(percent: string) {
  return shiftDecimal(percent, -2);
}

/** The API's rate, such as "0.09500000", as a percentage, "9.5". */
export function rateToPercent(rate: string) {
  return shiftDecimal(rate, 2);
}

/** Validate untrusted input for a new debt. `today` is a UTC date. */
export function parseDebt(
  value: unknown,
  today: string,
  accounts: { id: string; currency: string }[] = [],
): { ok: true; input: DebtInput } | { ok: false; errors: FieldErrors } {
  const raw = record(value);
  const errors: FieldErrors = {};
  const name = text(raw.name);
  const nameProblem = nameError(name);
  if (nameProblem) errors.name = nameProblem;
  const currency = raw.currency;
  if (currency !== "USD" && currency !== "INR") {
    errors.currency = "Choose USD or INR.";
  }
  const originalPrincipal = text(raw.originalPrincipal);
  if (
    !amountPattern.test(originalPrincipal) ||
    !/[1-9]/.test(originalPrincipal)
  ) {
    errors.originalPrincipal =
      "Enter the amount borrowed, such as 25000.00, with up to 8 decimal places.";
  }
  const minimumPayment = text(raw.minimumPayment);
  const minimumProblem = minimumError(minimumPayment);
  if (minimumProblem) errors.minimumPayment = minimumProblem;
  const term =
    typeof raw.termMonths === "number"
      ? String(raw.termMonths)
      : text(raw.termMonths);
  const termMonths = /^[1-9][0-9]{0,2}$/.test(term) ? Number(term) : 0;
  if (termMonths < 1 || termMonths > TERM_LIMIT) {
    errors.termMonths = `Enter the term in whole months, from 1 to ${TERM_LIMIT}.`;
  }
  const originatedOn = text(raw.originatedOn);
  if (!validDate(originatedOn)) errors.originatedOn = "Enter a date.";
  else if (originatedOn > today) {
    errors.originatedOn = "The start date can't be in the future.";
  }
  const annualRatePercent = text(raw.annualRatePercent);
  const rateProblem = percentError(annualRatePercent);
  if (rateProblem) errors.annualRatePercent = rateProblem;
  const accountId = text(raw.accountId) || null;
  if (accountId !== null) {
    const account = accounts.find(({ id }) => id === accountId);
    if (!isDebtId(accountId)) errors.accountId = "Choose an account.";
    else if (account && account.currency !== currency) {
      errors.accountId = "Choose an account in the debt's currency.";
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    input: {
      name,
      currency: currency as Currency,
      originalPrincipal,
      minimumPayment,
      termMonths,
      originatedOn,
      annualRatePercent,
      accountId,
    },
  };
}

/** Validate a new name and minimum payment for an existing debt. */
export function parseDebtChanges(
  value: unknown,
): { ok: true; changes: DebtChanges } | { ok: false; errors: FieldErrors } {
  const raw = record(value);
  const name = text(raw.name);
  const minimumPayment = text(raw.minimumPayment);
  const errors: FieldErrors = {};
  const nameProblem = nameError(name);
  if (nameProblem) errors.name = nameProblem;
  const minimumProblem = minimumError(minimumPayment);
  if (minimumProblem) errors.minimumPayment = minimumProblem;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, changes: { name, minimumPayment } };
}

/** Validate a rate change. Rates apply from the debt's start date onward. */
export function parseRateChange(
  value: unknown,
  originatedOn: string,
): { ok: true; input: RateInput } | { ok: false; errors: FieldErrors } {
  const raw = record(value);
  const effectiveFrom = text(raw.effectiveFrom);
  const annualRatePercent = text(raw.annualRatePercent);
  const errors: FieldErrors = {};
  if (!validDate(effectiveFrom)) errors.effectiveFrom = "Enter a date.";
  else if (effectiveFrom < originatedOn) {
    errors.effectiveFrom = "The rate can't start before the debt did.";
  }
  const rateProblem = percentError(annualRatePercent);
  if (rateProblem) errors.annualRatePercent = rateProblem;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, input: { effectiveFrom, annualRatePercent } };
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

/** Open liability accounts a debt can be linked to. */
export function linkableAccounts(accounts: AccountSummary[]) {
  return accounts.filter(
    (account) => account.kind === "liability" && !account.archived_on,
  );
}

/**
 * The stored figures a forecast can start from. The lender balance comes from the
 * linked account when it has one; the next due date is left for the owner.
 */
export function forecastPrefill(
  debt: StoredDebt,
  account: AccountSummary | undefined,
  today: string,
): ForecastPrefill {
  // A liability's balance is the amount owed, so a negative one isn't a usable balance.
  const amount = account?.balance.amount ?? null;
  const lenderBalance =
    amount !== null && /^\d/.test(amount) ? trimDecimal(amount) : "";
  return {
    id: debt.id,
    name: debt.name,
    currency: debt.currency,
    originalPrincipal: trimDecimal(debt.original_principal),
    minimumPayment: trimDecimal(debt.minimum_payment),
    rates: debt.rates
      .map(
        ({ effective_from, annual_rate }) =>
          `${effective_from} ${trimDecimal(annual_rate)}`,
      )
      .join("\n"),
    lenderBalance,
    balanceDate: lenderBalance
      ? (account?.balance.effective_at?.slice(0, 10) ?? today)
      : "",
  };
}
