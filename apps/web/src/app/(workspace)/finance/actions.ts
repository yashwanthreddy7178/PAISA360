"use server";

import { revalidatePath } from "next/cache";
import { financeRequest } from "./finance-api";

export async function updateFinance(
  _state: string,
  form: FormData,
): Promise<string> {
  const field = (key: string) => String(form.get(key) ?? "").trim();
  const entries = (key: string) =>
    form.getAll(key).map((item) => String(item).trim());
  const lines = () => {
    const amounts = entries("line_amount");
    return entries("line_key")
      .map((key, index) => ({ key, amount: amounts[index] ?? "" }))
      .filter(({ key, amount }) => key || amount);
  };
  const id = field("id");
  let path: string;
  let method = "POST";
  let data: object;
  if (id && !/^[a-f0-9-]{36}$/i.test(id)) return "Choose a valid record.";
  switch (field("operation")) {
    case "account":
      path = "manual-accounts";
      data = {
        name: field("name"),
        kind: field("kind"),
        currency: field("currency"),
        opening_balance: field("opening_balance"),
        opened_on: field("opened_on"),
      };
      break;
    case "account-update":
      path = `manual-accounts/${id}`;
      method = "PATCH";
      data = { name: field("name"), archived: field("archive") === "yes" };
      break;
    case "category":
      path = "categories";
      data = { name: field("name"), kind: field("kind") };
      break;
    case "rule":
      path = "category-rules";
      data = {
        merchant: field("merchant"),
        category_id: field("category_id"),
        effective_from: field("effective_from"),
        priority: Number(field("priority")),
      };
      break;
    case "activity":
      path = "transactions";
      data = {
        account_id: field("account_id"),
        kind: field("kind"),
        merchant: field("merchant"),
        effective_date: field("effective_date"),
        amount: field("amount"),
        category_id: field("category_id") || null,
      };
      break;
    case "override":
      path = `transactions/${id}/category`;
      method = "PUT";
      data = { category_id: field("category_id") || null };
      break;
    case "split": {
      path = `transactions/${id}/splits`;
      method = "PUT";
      const clear = field("clear") === "yes";
      const allocations = clear
        ? []
        : lines().map(({ key, amount }) => ({ category_id: key, amount }));
      if (!clear && allocations.length < 2)
        return "Enter at least two allocations.";
      data = { allocations };
      break;
    }
    case "payroll":
      path = "payroll";
      data = {
        account_id: field("account_id"),
        period_start: field("period_start"),
        period_end: field("period_end"),
        expected_on: field("expected_on"),
        gross: field("gross"),
        net: field("net"),
        deductions: lines().map(({ key, amount }) => ({ name: key, amount })),
      };
      break;
    case "receipt":
      path = `payroll/${id}/receipt`;
      method = "PUT";
      data = { received_on: field("received_on") };
      break;
    case "budget":
      path = "budgets";
      method = "PUT";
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
      method = "PUT";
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
    method,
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
