// Rules for recording payroll on the Income page. Only `.ts` imports, so the browser,
// the server actions and the web tests all load the same code.
import {
  compareDecimal,
  subtractDecimal,
  sumDecimals,
} from "../../../lib/decimal.ts";

export type DeductionLine = { name: string; amount: string };
export type NewPayroll = {
  accountId: string;
  periodStart: string;
  periodEnd: string;
  expectedOn: string;
  gross: string;
  deductions: DeductionLine[];
  net: string;
};
export type FieldErrors = Record<string, string>;
export type ActionFailure = "invalid" | "session" | "missing" | "unavailable";
export type ActionResult =
  { ok: true } | { ok: false; reason: ActionFailure; errors?: FieldErrors };
type Parsed<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors };

// The API's own limits.
const NAME_LIMIT = 200;
export const DEDUCTION_LIMIT = 50;
const amountPattern = /^(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const idPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const failureMessages: Record<ActionFailure, string> = {
  invalid: "Check the highlighted fields and try again.",
  session: "Your session has ended. Sign in again, then retry.",
  missing: "This pay period or account no longer exists. Reload the page.",
  unavailable:
    "Income is unavailable right now, so nothing was saved. Try again.",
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

/**
 * Gross pay less the deductions entered so far, or null while an amount isn't a number.
 * Blank deduction lines count as nothing.
 */
export function netFromGross(gross: string, deductions: DeductionLine[]) {
  const amounts = deductions.map(({ amount }) => amount.trim()).filter(Boolean);
  if (
    !amountPattern.test(gross.trim()) ||
    amounts.some((amount) => !amountPattern.test(amount))
  ) {
    return null;
  }
  return subtractDecimal(gross.trim(), sumDecimals(["0", ...amounts]));
}

/**
 * Expected pay for a pay period. As in the API, net pay is gross pay less deductions,
 * exactly; the form checks it first so it can say which figure is off.
 */
export function parsePayroll(
  input: unknown,
  accountIds: string[] | null = null,
): Parsed<NewPayroll> {
  const raw = record(input);
  const errors: FieldErrors = {};
  const accountId = text(raw.accountId);
  if (!isId(accountId) || (accountIds && !accountIds.includes(accountId))) {
    errors.accountId = "Choose the account the pay goes into.";
  }
  const periodStart = text(raw.periodStart);
  const periodEnd = text(raw.periodEnd);
  const expectedOn = text(raw.expectedOn);
  if (!validDate(periodStart)) errors.periodStart = "Enter a date.";
  if (!validDate(periodEnd)) errors.periodEnd = "Enter a date.";
  else if (!errors.periodStart && periodEnd < periodStart) {
    errors.periodEnd = "The pay period can't end before it starts.";
  }
  if (!validDate(expectedOn)) errors.expectedOn = "Enter a date.";
  const gross = text(raw.gross);
  if (!amountPattern.test(gross) || !/[1-9]/.test(gross)) {
    errors.gross =
      "Enter gross pay, such as 2800.00, with up to 8 decimal places.";
  }
  const rows: unknown[] = Array.isArray(raw.deductions) ? raw.deductions : [];
  // Blank lines are ignored. Errors keep each line's position in the form.
  const entries = rows
    .map((row, index) => ({
      index,
      name: text(record(row).name),
      amount: text(record(row).amount),
    }))
    .filter(({ name, amount }) => name || amount);
  if (entries.length > DEDUCTION_LIMIT) {
    errors.deductions = `Enter ${DEDUCTION_LIMIT} deductions or fewer.`;
  }
  for (const { index, name, amount } of entries) {
    if (!name) errors[`deduction-name-${index}`] = "Name the deduction.";
    else if (name.length > NAME_LIMIT) {
      errors[`deduction-name-${index}`] =
        `Use ${NAME_LIMIT} characters or fewer.`;
    }
    if (!amountPattern.test(amount)) {
      errors[`deduction-amount-${index}`] = "Enter the amount, such as 350.00.";
    }
  }
  const deductions = entries.map(({ name, amount }) => ({ name, amount }));
  const net = text(raw.net);
  if (!amountPattern.test(net) || !/[1-9]/.test(net)) {
    errors.net = "Enter net pay, such as 2450.00, with up to 8 decimal places.";
  } else if (Object.keys(errors).length === 0) {
    const expected = netFromGross(gross, deductions);
    if (expected === null || compareDecimal(expected, net) !== 0) {
      errors.net = `Net pay must equal gross pay less deductions: ${expected ?? "check the amounts"}.`;
    }
  }
  return Object.keys(errors).length > 0
    ? { ok: false, errors }
    : {
        ok: true,
        value: {
          accountId,
          periodStart,
          periodEnd,
          expectedOn,
          gross,
          deductions,
          net,
        },
      };
}

/** The date pay arrived. It can't be in the future. `today` is a UTC date. */
export function parseReceipt(
  input: unknown,
  today: string,
): Parsed<{ receivedOn: string }> {
  const receivedOn = text(record(input).receivedOn);
  if (!validDate(receivedOn)) {
    return { ok: false, errors: { receivedOn: "Enter a date." } };
  }
  if (receivedOn > today) {
    return {
      ok: false,
      errors: { receivedOn: "Record pay once it has arrived." },
    };
  }
  return { ok: true, value: { receivedOn } };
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
