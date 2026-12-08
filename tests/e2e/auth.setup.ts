import { expect, test as setup } from "@playwright/test";
import { authFile, credentials } from "./support";

// Signs in through the sign-in page once and saves the session for the other tests.
setup("sign in as the owner", { tag: "@e2" }, async ({ page }) => {
  const { email, password } = credentials();
  await page.goto("/signin");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await page.context().storageState({ path: authFile });
});
