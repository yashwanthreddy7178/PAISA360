import { expect, test } from "@playwright/test";

test(
  "TC-E2E-001 the signed-in owner reaches the overview",
  { tag: "@e2" },
  async ({ page }) => {
    await page.goto("/overview");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Your financial overview",
    );
    const navigation = page
      .getByRole("navigation", { name: "Primary" })
      .first();
    await expect(
      navigation.getByRole("link", { name: "Accounts" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Overview" }).first(),
    ).toHaveAttribute("aria-current", "page");
  },
);

test("TC-E2E-001 without a session the workspace asks to sign in", async ({
  browser,
}) => {
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await page.goto("/transactions");
  await expect(page).toHaveURL(/\/signin/);
  await page.getByLabel("Email").fill("someone@paisa360.test");
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByText("Sign-in failed. Check your email and password."),
  ).toBeVisible();
  await context.close();
});
