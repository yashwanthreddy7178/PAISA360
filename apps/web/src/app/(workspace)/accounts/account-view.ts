// Rules shared by the Accounts page and its server actions. No runtime imports, so the
// browser, the server and the web tests all load the same code.
import type { components } from "@paisa360/api-client";

export type AccountSummary = components["schemas"]["AccountSummary"];
type Currency = AccountSummary["currency"];
type Kind = "asset" | "liability";

export type ManualAccountInput = {
  name: string;
  kind: Kind;
  currency: Currency;
  openingBalance: string;
  openedOn: string;
};
export type FieldErrors = Partial<Record<keyof ManualAccountInput, string>>;
export type ActionFailure = "invalid" | "session" | "missing" | "unavailable";
export type ActionResult =
  { ok: true } | { ok: false; reason: ActionFailure; errors?: FieldErrors };

// The API's own limits for manual accounts.
const NAME_LIMIT = 200;
const amountPattern = /^-?(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const idPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const failureMessages: Record<ActionFailure, string> = {
  invalid: "Check the highlighted fields and try again.",
  session: "Your session has ended. Sign in again, then retry.",
  missing: "This account no longer exists. Reload the page.",
  unavailable:
    "Accounts are unavailable right now, so nothing was saved. Try again.",
};

export function todayUtc(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function isAccountId(value: unknown): value is string {
  return typeof value === "string" && idPattern.test(value);
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function parseName(
  value: unknown,
): { ok: true; name: string } | { ok: false; errors: FieldErrors } {
  const name = text(value);
  if (!name) return { ok: false, errors: { name: "Enter an account name." } };
  if (name.length > NAME_LIMIT) {
    return {
      ok: false,
      errors: { name: `Use ${NAME_LIMIT} characters or fewer.` },
    };
  }
  return { ok: true, name };
}

function validDate(value: string) {
  if (!datePattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && todayUtc(parsed) === value;
}

/** Validate untrusted input for a new manual account. `today` is a UTC date. */
export function parseManualAccount(
  value: unknown,
  today: string,
):
  { ok: true; input: ManualAccountInput } | { ok: false; errors: FieldErrors } {
  const raw = (typeof value === "object" && value !== null ? value : {}) as
    Record<string, unknown> | Record<string, never>;
  const errors: FieldErrors = {};
  const name = parseName(raw.name);
  if (!name.ok) Object.assign(errors, name.errors);
  const kind = raw.kind;
  if (kind !== "asset" && kind !== "liability") {
    errors.kind = "Choose asset or liability.";
  }
  const currency = raw.currency;
  if (currency !== "USD" && currency !== "INR") {
    errors.currency = "Choose USD or INR.";
  }
  const openingBalance = text(raw.openingBalance);
  if (!amountPattern.test(openingBalance)) {
    errors.openingBalance =
      "Use a decimal amount such as 125.00, with up to 8 decimal places.";
  } else if (kind === "liability" && openingBalance.startsWith("-")) {
    errors.openingBalance = "Enter the amount owed as a positive number.";
  }
  const openedOn = text(raw.openedOn);
  if (!validDate(openedOn)) {
    errors.openedOn = "Enter a date.";
  } else if (openedOn > today) {
    errors.openedOn = "The opening date can't be in the future.";
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    input: {
      name: name.ok ? name.name : "",
      kind: kind as Kind,
      currency: currency as Currency,
      openingBalance,
      openedOn,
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

const dateFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

function reportDate(value: string | null) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : dateFormat.format(parsed);
}

const connectionLabels = {
  connected: "Connected",
  repair_required: "Needs repair",
  disconnected: "Disconnected",
} as const;

export function needsReconnect(account: AccountSummary) {
  return (
    account.connection_status === "repair_required" ||
    account.connection_status === "disconnected"
  );
}

/** One line describing where an account's balance comes from and how current it is. */
export function accountNote(account: AccountSummary): {
  text: string;
  attention: boolean;
} {
  const kind =
    account.kind === "liability"
      ? "Liability"
      : account.kind === "asset"
        ? "Asset"
        : "Account";
  if (account.source === "manual") {
    return { text: `Manual · ${kind}`, attention: false };
  }
  const parts = [account.institution ?? "Linked account"];
  if (account.connection_status) {
    parts.push(connectionLabels[account.connection_status]);
  }
  const { status, effective_at } = account.balance;
  const date = reportDate(effective_at);
  if (status === "missing" || !date) parts.push("Balance unavailable");
  else if (status === "stale")
    parts.push(`Balance from ${date}, may be out of date`);
  else parts.push(`Balance as of ${date}`);
  return {
    text: parts.join(" · "),
    attention: needsReconnect(account) || status !== "fresh",
  };
}

function byName(a: AccountSummary, b: AccountSummary) {
  const left = a.name.toLowerCase();
  const right = b.name.toLowerCase();
  return left < right ? -1 : left > right ? 1 : a.id < b.id ? -1 : 1;
}

export function groupByCountry(accounts: AccountSummary[]) {
  return [
    { country: "United States", currency: "USD" },
    { country: "India", currency: "INR" },
  ]
    .map(({ country, currency }) => ({
      country,
      accounts: accounts
        .filter((account) => account.currency === currency)
        .sort(byName),
    }))
    .filter(({ accounts: group }) => group.length > 0);
}

export function accountMetrics(accounts: AccountSummary[]) {
  return {
    total: accounts.length,
    institutions: new Set(
      accounts
        .filter(
          (account) =>
            account.source === "plaid" &&
            account.connection_status !== "disconnected",
        )
        .map((account) => account.institution ?? account.connection_id),
    ).size,
    attention: accounts.filter((account) => accountNote(account).attention)
      .length,
  };
}
