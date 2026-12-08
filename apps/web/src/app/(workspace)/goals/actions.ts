"use server";

import { redirect } from "next/navigation";
import { financeRequest } from "../../../lib/finance-api";

export async function createGoal(form: FormData) {
  const monthly = String(form.get("monthly_assumption") ?? "").trim();
  const response = await financeRequest("goals", {
    method: "POST",
    body: JSON.stringify({
      name: form.get("name"),
      kind: form.get("kind"),
      currency: form.get("currency"),
      target_on: form.get("target_on"),
      target_amount: String(form.get("target_amount") ?? "").trim(),
      monthly_assumption: monthly || null,
    }),
  });
  redirect(response?.ok ? "/goals" : "/goals?error=create");
}

export async function recordContribution(id: string, form: FormData) {
  const response = await financeRequest(
    `goals/${encodeURIComponent(id)}/contributions`,
    {
      method: "POST",
      body: JSON.stringify({
        occurred_on: form.get("occurred_on"),
        amount: String(form.get("amount") ?? "").trim(),
      }),
    },
  );
  redirect(response?.ok ? "/goals" : "/goals?error=contribution");
}
