// Rules for setting budget targets on the Budgets page. Only `.ts` imports, so the
// browser, the server actions and the web tests all load the same code.
import {
  type ActionResult as Result,
  type Parsed,
  amountPattern,
  failureMessages as messages,
  isId,
  parsed,
  record,
  resultFor as result,
  text,
} from "../../../lib/forms.ts";

export type BudgetInput = {
  categoryId: string;
  month: string;
  currency: "USD" | "INR";
  planned: string;
  rollover: boolean;
};
export type FieldErrors = Partial<Record<keyof BudgetInput, string>>;
export type ActionResult = Result<FieldErrors>;

// A month the API can count to the end of.
const monthPattern = /^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/;

export const failureMessages = messages(
  "This category no longer exists. Reload the page.",
  "Budgets are unavailable right now, so nothing was saved. Try again.",
);
export const resultFor = (status: number | null): ActionResult =>
  result<FieldErrors>(status);

/**
 * A monthly target for a spending category: a planned amount of zero or more.
 * `expenseCategoryIds`, when given, are the categories the form offered.
 */
export function parseBudget(
  input: unknown,
  expenseCategoryIds: string[] | null = null,
): Parsed<BudgetInput, FieldErrors> {
  const raw = record(input);
  const errors: FieldErrors = {};
  const categoryId = text(raw.categoryId);
  if (
    !isId(categoryId) ||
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
  return parsed(errors, () => ({
    categoryId,
    month,
    currency: currency as BudgetInput["currency"],
    planned,
    rollover: raw.rollover === true || raw.rollover === "on",
  }));
}
