import { expect, test } from "@playwright/test";
import { addManualAccount, todayUtc, unique } from "./support";

test("TC-IMP-001 an owner previews and imports a bank statement", async ({
  page,
}) => {
  const account = unique("E2E statement");
  const cafe = unique("E2E cafe");
  await addManualAccount(page, account, "1000");

  await page.goto("/imports");
  await page.getByLabel("Bank statement").check();
  await page
    .getByLabel("Import into")
    .selectOption({ label: `${account} (USD)` });
  await page.getByLabel("File").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "date,amount,currency,kind,merchant",
        `${todayUtc()},12.50,USD,expense,${cafe}`,
        `${todayUtc()},40.00,USD,expense,E2E market`,
        "",
      ].join("\n"),
    ),
  });
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText("2 rows ready.")).toBeVisible();
  await expect(page.getByRole("table")).toContainText(cafe);

  await page.getByRole("button", { name: "Confirm import" }).click();
  await expect(
    page.getByText(`Imported 2 transactions into ${account}.`),
  ).toBeVisible();
  await page.getByRole("link", { name: "View transactions" }).click();
  await expect(page).toHaveURL(/\/transactions\?account=/);
  await expect(page.getByRole("heading", { name: cafe })).toBeVisible();
});
