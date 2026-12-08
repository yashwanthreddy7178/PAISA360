// Rules every workspace form and its server action share. No runtime imports, so the
// browser, the server actions and the web tests all load the same code.

export type ActionFailure = "invalid" | "session" | "missing" | "unavailable";
export type ActionResult<E = Record<string, string>> =
  { ok: true } | { ok: false; reason: ActionFailure; errors?: E };
/** Validated input, or the errors to show beside each field. */
export type Parsed<T, E = Record<string, string>> =
  { ok: true; value: T } | { ok: false; errors: E };

/** The value when there are no errors. `value` only runs then. */
export function parsed<T, E extends object>(
  errors: E,
  value: () => T,
): Parsed<T, E> {
  return Object.keys(errors).length > 0
    ? { ok: false, errors }
    : { ok: true, value: value() };
}

/** An amount of zero or more with up to eight decimal places, as the API accepts. */
export const amountPattern = /^(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?$/;
/** The same, with an optional minus sign. */
export const signedAmountPattern =
  /^-?(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const idPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Today's date in UTC, as YYYY-MM-DD. */
export function todayUtc(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function isId(value: unknown): value is string {
  return typeof value === "string" && idPattern.test(value);
}

/** A trimmed string, or "" for anything else. */
export function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

/** An object's fields, or none for anything else. */
export function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

/** A real calendar date written as YYYY-MM-DD. */
export function validDate(value: string) {
  if (!datePattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && todayUtc(parsed) === value;
}

/**
 * The filled-in lines of a repeating field, trimmed. Blank lines are left out, and each
 * keeps its `index` in the form so an error can point at the right line.
 */
export function filledLines<K extends string>(
  input: unknown,
  keys: readonly K[],
): ({ index: number } & Record<K, string>)[] {
  const rows: unknown[] = Array.isArray(input) ? input : [];
  return rows
    .map((row, index) => {
      const fields = record(row);
      const line = { index } as { index: number } & Record<K, string>;
      for (const key of keys) {
        (line as Record<string, unknown>)[key] = text(fields[key]);
      }
      return line;
    })
    .filter((line) => keys.some((key) => line[key]));
}

/** An amount above zero. */
export function isPositiveAmount(value: string) {
  return amountPattern.test(value) && /[1-9]/.test(value);
}

/** What a failed save tells the owner. Only the missing and unavailable cases differ. */
export function failureMessages(
  missing: string,
  unavailable: string,
): Record<ActionFailure, string> {
  return {
    invalid: "Check the highlighted fields and try again.",
    session: "Your session has ended. Sign in again, then retry.",
    missing,
    unavailable,
  };
}

/** Map the API's answer to a save. `null` means the API couldn't be reached. */
export function resultFor<E = Record<string, string>>(
  status: number | null,
): ActionResult<E> {
  if (status !== null && status >= 200 && status < 300) return { ok: true };
  if (status === 401) return { ok: false, reason: "session" };
  if (status === 404) return { ok: false, reason: "missing" };
  if (status === 400 || status === 409 || status === 422) {
    return { ok: false, reason: "invalid" };
  }
  return { ok: false, reason: "unavailable" };
}
