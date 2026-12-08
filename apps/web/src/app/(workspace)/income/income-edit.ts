// Rules for recording payroll on the Income page. Only `.ts` imports, so the browser,
// the server actions and the web tests all load the same code.
import {
  compareDecimal,
  subtractDecimal,
  sumDecimals,
} from "../../../lib/decimal.ts";
import {
  type ActionResult as Result,
  type Parsed,
  amountPattern,
  failureMessages as messages,
  filledLines,
  isId,
  isPositiveAmount,
  parsed,
  record,
  resultFor as result,
  text,
  validDate,
} from "../../../lib/forms.ts";

export { isId } from "../../../lib/forms.ts";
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
export type ActionResult = Result<FieldErrors>;

// The API's own limits.
const NAME_LIMIT = 200;
export const DEDUCTION_LIMIT = 50;

export const failureMessages = messages(
  "This pay period or account no longer exists. Reload the page.",
  "Income is unavailable right now, so nothing was saved. Try again.",
);
export const resultFor = (status: number | null): ActionResult =>
  result<FieldErrors>(status);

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
  if (!isPositiveAmount(gross)) {
    errors.gross =
      "Enter gross pay, such as 2800.00, with up to 8 decimal places.";
  }
  const entries = filledLines(raw.deductions, ["name", "amount"] as const);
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
  if (!isPositiveAmount(net)) {
    errors.net = "Enter net pay, such as 2450.00, with up to 8 decimal places.";
  } else if (Object.keys(errors).length === 0) {
    const expected = netFromGross(gross, deductions);
    if (expected === null || compareDecimal(expected, net) !== 0) {
      errors.net = `Net pay must equal gross pay less deductions: ${expected ?? "check the amounts"}.`;
    }
  }
  return parsed(errors, () => ({
    accountId,
    periodStart,
    periodEnd,
    expectedOn,
    gross,
    deductions,
    net,
  }));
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
