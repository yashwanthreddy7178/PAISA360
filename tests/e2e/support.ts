// What the end-to-end tests share. Records are created through the UI, each with a
// unique name, so a retried test never collides with an earlier attempt.
import { expect, type Page } from "@playwright/test";

/** The signed-in owner's browser state. It holds the session cookie, so it's ignored by Git. */
export const authFile = "tests/e2e/.auth/owner.json";

/** The owner's sign-in. `scripts/e2e_stack.py` sets synthetic values; E2 uses secrets. */
export function credentials() {
  const email = process.env.E2E_EMAIL;
  const password = process.env.E2E_PASSWORD;
  if (!email || !password) {
    throw new Error(
      "Set E2E_EMAIL and E2E_PASSWORD, or run scripts/e2e_stack.py.",
    );
  }
  return { email, password };
}

/** `name` with a short random suffix. */
export function unique(name: string) {
  return `${name} ${Math.random().toString(36).slice(2, 7)}`;
}

/** Today's date in UTC, as the app counts days. */
export function todayUtc(offsetDays = 0) {
  return new Date(Date.now() + offsetDays * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/** Add a manual USD account on the Accounts page. */
export async function addManualAccount(
  page: Page,
  name: string,
  openingBalance: string,
  kind: "asset" | "liability" = "asset",
) {
  await page.goto("/accounts");
  await page.getByRole("button", { name: "Add manual account" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Account name").fill(name);
  await dialog.getByLabel("Type").selectOption(kind);
  await dialog.getByLabel("Currency").selectOption("USD");
  await dialog.getByLabel("Opening balance").fill(openingBalance);
  await dialog.getByRole("button", { name: "Save account" }).click();
  await expect(page.getByText("Account added.")).toBeVisible();
}

/** Add a spending category on the Transactions page. */
export async function addSpendingCategory(page: Page, name: string) {
  await page.goto("/transactions");
  await page.getByRole("button", { name: "Add category" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Category name").fill(name);
  await dialog.getByLabel("Used for").selectOption("expense");
  await dialog.getByRole("button", { name: "Save category" }).click();
  await expect(page.getByText(`${name} added.`)).toBeVisible();
}
