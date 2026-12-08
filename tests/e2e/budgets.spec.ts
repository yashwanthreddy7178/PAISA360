import { expect, test } from "@playwright/test";
import { addSpendingCategory, unique } from "./support";

test("PFA1-129 an owner sets and changes a monthly budget", async ({
  page,
}) => {
  const category = unique("E2E dining");
  await addSpendingCategory(page, category);

  await page.goto("/budgets");
  await page.getByRole("button", { name: "New budget" }).click();
  const create = page.getByRole("dialog");
  await create
    .getByLabel("Spending category")
    .selectOption({ label: category });
  await create.getByLabel("Currency").selectOption("USD");
  await create.getByLabel("Planned amount").fill("200");
  await create.getByRole("button", { name: "Save budget" }).click();
  await expect(page.getByText("Budget saved.")).toBeVisible();

  const allocation = page.getByRole("listitem").filter({ hasText: category });
  await expect(allocation).toContainText("of $200.00");

  await page
    .getByRole("button", { name: `Edit the ${category} budget in USD` })
    .click();
  const edit = page.getByRole("dialog");
  await expect(edit.getByLabel("Planned amount")).toHaveValue("200");
  await edit.getByLabel("Planned amount").fill("250");
  await edit.getByRole("button", { name: "Save budget" }).click();
  await expect(page.getByText("Budget saved.")).toBeVisible();
  await expect(allocation).toContainText("of $250.00");
});
