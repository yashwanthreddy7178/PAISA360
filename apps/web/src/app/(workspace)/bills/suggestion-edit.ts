// Rules for tracking a suggested recurring expense as a bill. No runtime imports, so
// the browser, the server actions and the web tests all load the same code.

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
export type ActionFailure = "invalid" | "session" | "missing" | "unavailable";
export type ActionResult =
  { ok: true } | { ok: false; reason: ActionFailure; errors?: FieldErrors };

// The API's own limits for bills.
const NAME_LIMIT = 200;
const amountPattern = /^(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
// An IANA name such as America/Phoenix or UTC. The API checks that it exists.
const zonePattern = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/;
const idPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const failureMessages: Record<ActionFailure, string> = {
  invalid: "Check the highlighted fields and try again.",
  session: "Your session has ended. Sign in again, then retry.",
  missing:
    "This suggestion is no longer available, because its charges changed. Reload the page.",
  unavailable:
    "Bills are unavailable right now, so nothing was saved. Try again.",
};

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

export function isId(value: unknown): value is string {
  return typeof value === "string" && idPattern.test(value);
}

/**
 * A bill for a suggested expense. Its currency must be the expense's `currency`, as the
 * API requires.
 */
export function parseAcceptance(
  input: unknown,
  currency: string,
): { ok: true; value: Acceptance } | { ok: false; errors: FieldErrors } {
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
  if (!amountPattern.test(amount) || !/[1-9]/.test(amount)) {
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
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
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
    },
  };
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
