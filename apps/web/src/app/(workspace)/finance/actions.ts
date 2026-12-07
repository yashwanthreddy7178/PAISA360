"use server";

import { revalidatePath } from "next/cache";
import { financeRequest } from "./finance-api";

export async function updateFinance(
  _state: string,
  form: FormData,
): Promise<string> {
  const field = (key: string) => String(form.get(key) ?? "").trim();
  let path: string;
  let data: object;
  // Transactions, categories, rules and splits are recorded on the Transactions page,
  // and payroll and receipts on the Income page.
  switch (field("operation")) {
    case "budget":
      path = "budgets";
      data = {
        category_id: field("category_id"),
        month: `${field("month")}-01`,
        currency: field("currency"),
        planned: field("planned"),
        rollover: field("rollover") === "yes",
      };
      break;
    case "bill":
      path = "recurring-expenses/decision";
      data = {
        account_id: field("account_id"),
        merchant: field("merchant"),
        dismissed: field("decision") === "dismiss",
      };
      break;
    default:
      return "Choose a supported action.";
  }
  const response = await financeRequest(path, {
    method: "PUT",
    body: JSON.stringify(data),
  });
  if (response?.ok) {
    revalidatePath("/finance");
    return "Saved.";
  }
  if (response?.status === 401) return "Your session ended. Sign in again.";
  if (response?.status === 404) return "This record is unavailable.";
  if (response?.status === 409)
    return "This record conflicts with an existing entry.";
  if (response?.status === 422) return "Check dates, amounts, and categories.";
  return "Financial data is temporarily unavailable.";
}
