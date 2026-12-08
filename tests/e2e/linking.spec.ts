import { expect, test } from "@playwright/test";

// The end-to-end stack runs without Plaid credentials, so no bank or Plaid service is
// contacted. Linking must fail safely and point to manual entry. Plaid's own Link window
// is covered by the sandbox rehearsal in docs/local-development.md, not by this suite.
test("connecting a bank without Plaid fails safely and offers manual entry", async ({
  page,
}) => {
  await page.goto("/accounts/connect");
  await page.getByRole("button", { name: "Continue with Plaid" }).click();
  await expect(
    page.getByText(
      "Plaid Link is unavailable. Try again or add an account manually.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Continue with Plaid" }),
  ).toBeEnabled();
  await expect(
    page.getByRole("link", { name: "Add manual account" }),
  ).toHaveAttribute("href", "/accounts#add-manual-account");
});
