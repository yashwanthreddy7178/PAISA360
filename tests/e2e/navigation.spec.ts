import { expect, test } from "@playwright/test";

// On a phone the sidebar is hidden. The bottom bar links three sections, and its More
// menu, a shadcn/ui popover, links the rest.
test("on a phone, the More menu reaches every other section", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/overview");
  const more = page.getByRole("button", { name: "More" });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  const menu = page.getByRole("dialog");
  for (const section of [
    "Budgets",
    "Debts",
    "Bills",
    "Documents",
    "Settings",
  ]) {
    await expect(menu.getByRole("link", { name: section })).toBeVisible();
  }
  await menu.getByRole("link", { name: "Documents" }).click();
  await expect(page).toHaveURL(/\/imports$/);
  await expect(menu).toBeHidden();
  await expect(more).toHaveAttribute("data-active", "true");
});
