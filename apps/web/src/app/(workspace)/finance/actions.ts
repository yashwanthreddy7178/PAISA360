"use server";

import { revalidatePath } from "next/cache";
import { financeRequest } from "./finance-api";

export async function updateFinance(
  _state: string,
  form: FormData,
): Promise<string> {
  const field = (key: string) => String(form.get(key) ?? "").trim();
  // Transactions, categories, rules and splits are recorded on the Transactions page,
  // payroll on the Income page and budget targets on the Budgets page.
  if (field("operation") !== "bill") return "Choose a supported action.";
  const response = await financeRequest("recurring-expenses/decision", {
    method: "PUT",
    body: JSON.stringify({
      account_id: field("account_id"),
      merchant: field("merchant"),
      dismissed: field("decision") === "dismiss",
    }),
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
