// Rules for tracking a suggested recurring expense as a bill. Only `.ts` imports, so
// the browser, the server actions and the web tests all load the same code.
import {
  type ActionResult as Result,
  type Parsed,
  failureMessages as messages,
  isId,
  isPositiveAmount,
  parsed,
  record,
  resultFor as result,
  text,
  validDate,
} from "../../../lib/forms.ts";

export { isId } from "../../../lib/forms.ts";
export type Recurrence = "once" | "weekly" | "monthly";
export type NewBill = {
  name: string;
  amount: string;
  currency: "USD" | "INR";
  firstDueOn: string;
  recurrence: Recurrence;
  timeZone: string;
  reminderDays: number;
  remindersEnabled: boolean;
};
export type Acceptance = { accountId: string; merchant: string; bill: NewBill };
export type FieldErrors = Partial<Record<keyof NewBill, string>>;
export type ActionResult = Result<FieldErrors>;

// The API's own limits for bills.
const NAME_LIMIT = 200;
// An IANA name such as America/Phoenix or UTC. The API checks that it exists.
const zonePattern = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/;

export const failureMessages = messages(
  "This suggestion is no longer available, because its charges changed. Reload the page.",
  "Bills are unavailable right now, so nothing was saved. Try again.",
);
export const resultFor = (status: number | null): ActionResult =>
  result<FieldErrors>(status);

/**
 * A bill for a suggested expense. Its currency must be the expense's `currency`, as the
 * API requires.
 */
export function parseAcceptance(
  input: unknown,
  currency: string,
): Parsed<Acceptance, FieldErrors> {
  const raw = record(input);
  const bill = record(raw.bill);
  const errors: FieldErrors = {};
  const accountId = text(raw.accountId);
  const merchant = text(raw.merchant);
  const name = text(bill.name);
  if (!name) errors.name = "Name the bill.";
  else if (name.length > NAME_LIMIT) {
    errors.name = `Use ${NAME_LIMIT} characters or fewer.`;
  }
  const amount = text(bill.amount);
  if (!isPositiveAmount(amount)) {
    errors.amount = "Enter a positive amount, such as 49.99.";
  }
  if (
    bill.currency !== currency ||
    (currency !== "USD" && currency !== "INR")
  ) {
    errors.currency = `Bills for this expense are in ${currency}.`;
  }
  const firstDueOn = text(bill.firstDueOn);
  if (!validDate(firstDueOn)) errors.firstDueOn = "Enter a date.";
  const recurrence = bill.recurrence;
  if (
    recurrence !== "once" &&
    recurrence !== "weekly" &&
    recurrence !== "monthly"
  ) {
    errors.recurrence = "Choose how often it repeats.";
  }
  const timeZone = text(bill.timeZone);
  if (timeZone.length > 128 || !zonePattern.test(timeZone)) {
    errors.timeZone = "Enter a time zone such as America/Phoenix.";
  }
  const daysText =
    typeof bill.reminderDays === "number"
      ? String(bill.reminderDays)
      : text(bill.reminderDays);
  const reminderDays = /^\d{1,2}$/.test(daysText) ? Number(daysText) : -1;
  if (reminderDays < 0 || reminderDays > 30) {
    errors.reminderDays = "Enter 0 to 30 days.";
  }
  if (!isId(accountId) || !merchant) {
    return {
      ok: false,
      errors: {
        ...errors,
        name: errors.name ?? "Reload the page and try again.",
      },
    };
  }
  return parsed(errors, () => ({
    accountId,
    merchant,
    bill: {
      name,
      amount,
      currency: currency as NewBill["currency"],
      firstDueOn,
      recurrence: recurrence as Recurrence,
      timeZone,
      reminderDays,
      remindersEnabled: bill.remindersEnabled === true,
    },
  }));
}
