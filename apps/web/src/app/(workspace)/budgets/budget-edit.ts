// Rules for setting budget targets on the Budgets page. No runtime imports, so the
// browser, the server actions and the web tests all load the same code.

export type BudgetInput = {
  categoryId: string;
  month: string;
  currency: "USD" | "INR";
  planned: string;
  rollover: boolean;
};
export type FieldErrors = Partial<Record<keyof BudgetInput, string>>;
export type ActionFailure = "invalid" | "session" | "missing" | "unavailable";
export type ActionResult =
  { ok: true } | { ok: false; reason: ActionFailure; errors?: FieldErrors };

// The API's own limits: a planned amount of zero or more, and a month the API can
// count to the end of.
const amountPattern = /^(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?$/;
const monthPattern = /^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/;
const idPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const failureMessages: Record<ActionFailure, string> = {
  invalid: "Check the highlighted fields and try again.",
  session: "Your session has ended. Sign in again, then retry.",
  missing: "This category no longer exists. Reload the page.",
  unavailable:
    "Budgets are unavailable right now, so nothing was saved. Try again.",
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * A monthly target for a spending category. `expenseCategoryIds`, when given, are the
 * categories the form offered.
 */
export function parseBudget(
  input: unknown,
  expenseCategoryIds: string[] | null = null,
): { ok: true; value: BudgetInput } | { ok: false; errors: FieldErrors } {
  const raw = (
    typeof input === "object" && input !== null ? input : {}
  ) as Record<string, unknown>;
  const errors: FieldErrors = {};
  const categoryId = text(raw.categoryId);
  if (
    !idPattern.test(categoryId) ||
    (expenseCategoryIds && !expenseCategoryIds.includes(categoryId))
  ) {
    errors.categoryId = "Choose a spending category.";
  }
  const month = text(raw.month);
  if (!monthPattern.test(month) || month === "9999-12") {
    errors.month = "Choose a month.";
  }
  const currency = raw.currency;
  if (currency !== "USD" && currency !== "INR") {
    errors.currency = "Choose USD or INR.";
  }
  const planned = text(raw.planned);
  if (!amountPattern.test(planned)) {
    errors.planned =
      "Enter the amount to spend, such as 400.00, with up to 8 decimal places.";
  }
  const rollover = raw.rollover === true || raw.rollover === "on";
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      categoryId,
      month,
      currency: currency as BudgetInput["currency"],
      planned,
      rollover,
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
