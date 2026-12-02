"use server";

import { redirect } from "next/navigation";
import { financeRequest } from "../finance/finance-api";

export async function createBill(form: FormData) {
  const response = await financeRequest("bills", {
    method: "POST",
    body: JSON.stringify({
      name: form.get("name"),
      amount: String(form.get("amount") ?? "").trim(),
      currency: form.get("currency"),
      first_due_on: form.get("first_due_on"),
      recurrence: form.get("recurrence"),
      time_zone: String(form.get("time_zone") ?? "").trim(),
      reminder_days: Number(form.get("reminder_days")),
      reminders_enabled: form.has("reminders_enabled"),
    }),
  });
  redirect(response?.ok ? "/bills" : "/bills?error=create");
}

export async function markBillPaid(id: string, date: string) {
  const response = await financeRequest(
    `bills/${encodeURIComponent(id)}/occurrences/${encodeURIComponent(date)}/paid`,
    { method: "PUT" },
  );
  redirect(response?.ok ? "/bills" : "/bills?error=paid");
}

export async function setBillReminders(id: string, enabled: boolean) {
  const response = await financeRequest(
    `bills/${encodeURIComponent(id)}/reminders?enabled=${enabled}`,
    { method: "PUT" },
  );
  redirect(response?.ok ? "/bills" : "/bills?error=preference");
}
