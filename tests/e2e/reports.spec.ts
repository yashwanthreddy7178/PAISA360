import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("an owner exports the month's financial report as CSV", async ({
  page,
}) => {
  await page.goto("/reports");
  await expect(
    page.getByRole("heading", { level: 1, name: "Reports and analytics" }),
  ).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("paisa360-report.csv");
  const csv = await readFile(await file.path(), "utf8");
  expect(csv).toContain("end_exclusive");
});
