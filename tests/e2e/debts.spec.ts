import { expect, test } from "@playwright/test";
import { todayUtc, unique } from "./support";

test("PFA1-126 an owner stores a debt and forecasts its payoff", async ({
  page,
}) => {
  const loan = unique("E2E car loan");
  await page.goto("/debts");
  await page.getByRole("button", { name: "Add a debt" }).click();
  const add = page.getByRole("dialog");
  await add.getByLabel("Name").fill(loan);
  await add.getByLabel("Currency").selectOption("USD");
  await add.getByLabel("Amount borrowed").fill("18000");
  await add.getByLabel("Minimum monthly payment").fill("350");
  await add.getByLabel("Term in months").fill("60");
  await add.getByLabel("Annual interest rate (%)").fill("6.5");
  await add.getByRole("button", { name: "Save debt" }).click();
  await expect(page.getByText(`${loan} added.`)).toBeVisible();

  const row = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: loan }),
  });
  await expect(row).toContainText("$18,000.00");
  await expect(row).toContainText("6.5%");

  // The forecast starts from the stored debt; the balance and dates come from the owner.
  const debt = page.getByRole("group", { name: "Debt 1" });
  await debt
    .getByLabel("Fill in from a stored debt")
    .selectOption({ label: `${loan} (USD)` });
  await expect(debt.getByLabel("Name")).toHaveValue(loan);
  await expect(debt.getByLabel("Original principal")).toHaveValue("18000");
  await debt.getByLabel("Lender balance").fill("17000");
  await debt.getByLabel("Balance date").fill(todayUtc());
  await debt.getByLabel("Next due date").fill(todayUtc(15));
  await page.getByLabel("Monthly income (USD)").fill("6000");
  await page.getByLabel("Monthly non-debt expenses (USD)").fill("3500");
  await page.getByRole("button", { name: "Compare forecasts" }).click();
  await expect(page.getByText("Forecasts ready.")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Forecast comparison" }),
  ).toBeVisible();
});
