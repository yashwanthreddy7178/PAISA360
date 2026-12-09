import { expect, test } from "@playwright/test";
import { addManualAccount, addSpendingCategory, unique } from "./support";

test("PFA1-127 an owner records, categorizes and splits a transaction", async ({
  page,
}) => {
  const account = unique("E2E spending");
  const food = unique("E2E food");
  const home = unique("E2E home");
  const merchant = unique("E2E grocer");
  await addManualAccount(page, account, "500");
  await addSpendingCategory(page, food);
  await addSpendingCategory(page, home);

  await page.goto("/transactions");
  await page.getByRole("button", { name: "Record transaction" }).click();
  const record = page.getByRole("dialog");
  await record
    .getByLabel("Account")
    .selectOption({ label: `${account} (USD)` });
  await record.getByLabel("Type").selectOption("expense");
  await record.getByLabel("Merchant or description").fill(merchant);
  await record.getByLabel("Amount").fill("42.50");
  await record.getByLabel("Category").selectOption({ label: food });
  await record.getByRole("button", { name: "Save transaction" }).click();
  await expect(page.getByText("Transaction recorded.")).toBeVisible();

  const row = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: merchant }),
  });
  await expect(row).toContainText(food);
  await expect(row).toContainText("-$42.50");

  await row.getByLabel(`Actions for ${merchant}`).click();
  await page.getByRole("menuitem", { name: `Split ${merchant}` }).click();
  const split = page.getByRole("dialog");
  await split.getByLabel("Category 1").selectOption({ label: food });
  await split.getByLabel("Amount 1").fill("30");
  await split.getByLabel("Category 2").selectOption({ label: home });
  await split.getByLabel("Amount 2").fill("12.50");
  await expect(split.getByText("Left to allocate:")).toContainText("$0.00");
  await split.getByRole("button", { name: "Save split" }).click();
  await expect(page.getByText("Split saved.")).toBeVisible();
  await expect(row).toContainText("Split across categories");
});
