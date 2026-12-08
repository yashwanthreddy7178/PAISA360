"use server";

import { redirect } from "next/navigation";
import { financeRequest } from "../../../lib/finance-api";

export async function recordActivity(form: FormData) {
  const disposedCost = String(form.get("disposed_cost") ?? "").trim();
  const response = await financeRequest("portfolio/activity", {
    method: "POST",
    body: JSON.stringify({
      kind: form.get("kind"),
      occurred_on: form.get("occurred_on"),
      currency: form.get("currency"),
      amount: String(form.get("amount") ?? "").trim(),
      disposed_cost: disposedCost || null,
    }),
  });
  redirect(response?.ok ? "/investments" : "/investments?error=activity");
}

export async function saveHolding(id: string | null, form: FormData) {
  const data = Object.fromEntries(
    [
      "instrument_key",
      "quantity",
      "acquisition_cost",
      "currency",
      "asset_class",
      "country",
      "unit_price",
      "price_as_of",
    ].map((field) => [field, String(form.get(field) ?? "").trim() || null]),
  );
  const response = await financeRequest(
    id ? `holdings/${encodeURIComponent(id)}` : "holdings",
    {
      method: id ? "PUT" : "POST",
      body: JSON.stringify(data),
    },
  );
  redirect(response?.ok ? "/investments" : "/investments?error=save");
}

export async function deleteHolding(id: string) {
  const response = await financeRequest(`holdings/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  redirect(response?.ok ? "/investments" : "/investments?error=delete");
}
