import { rm } from "node:fs/promises";
import { expect, test as teardown } from "@playwright/test";
import { authFile } from "./support";

// Signing out revokes the saved session on the server, so the token is useless afterwards.
teardown(
  "sign out and forget the session",
  { tag: "@e2" },
  async ({ page }) => {
    await page.goto("/settings");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/signin$/);
    await rm(authFile, { force: true });
  },
);
