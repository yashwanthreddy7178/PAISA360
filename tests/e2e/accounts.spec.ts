import { expect, test } from "@playwright/test";
import { addManualAccount, unique } from "./support";

test("TC-FE-004 an owner adds, renames and archives manual accounts", async ({
  page,
}) => {
  const checking = unique("E2E checking");
  const card = unique("E2E card");
  await addManualAccount(page, checking, "1200");
  await addManualAccount(page, card, "300", "liability");

  const checkingRow = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: checking }),
  });
  await expect(checkingRow).toContainText("$1,200.00");
  await expect(checkingRow).toContainText("Manual · Asset");
  await expect(
    page
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { name: card }) }),
  ).toContainText("Manual · Liability");

  const renamed = unique("E2E everyday");
  await page.getByLabel(`Actions for ${checking}`).click();
  await page.getByRole("menuitem", { name: `Rename ${checking}` }).click();
  const rename = page.getByRole("dialog");
  await rename.getByLabel("Account name").fill(renamed);
  await rename.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByText("Account renamed.")).toBeVisible();
  await expect(page.getByRole("heading", { name: renamed })).toBeVisible();

  await page.getByLabel(`Actions for ${card}`).click();
  await page.getByRole("menuitem", { name: `Archive ${card}` }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Archive account" })
    .click();
  await expect(page.getByText("Account archived.")).toBeVisible();
  await expect(page.getByRole("heading", { name: card })).toHaveCount(0);
});
