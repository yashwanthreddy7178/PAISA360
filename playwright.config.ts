// End-to-end tests (PFA1-105). `python scripts/e2e_stack.py` runs them against a
// disposable full stack. With E2E_TARGET=e2 they run the login smoke test against the
// deployed E2 site instead.
import { defineConfig, devices } from "@playwright/test";
import { authFile } from "./tests/e2e/support";

const e2 = process.env.E2E_TARGET === "e2";
const port = Number(process.env.E2E_WEB_PORT ?? 3100);
const baseURL = e2 ? process.env.E2E_BASE_URL : `http://localhost:${port}`;

if (e2 && !baseURL?.startsWith("https://")) {
  throw new Error("Set E2E_BASE_URL to the E2 site's https:// origin.");
}

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "test-results/e2e",
  // One synthetic owner and one database, so tests run in order.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // The HTML report shows each step's arguments, including the typed password, so E2
  // runs only print to the log, where GitHub masks secrets.
  reporter: e2
    ? [["list"]]
    : [
        ["list"],
        ["html", { outputFolder: "playwright-report", open: "never" }],
      ],
  // In E2, only the login smoke test runs.
  grep: e2 ? /@e2/ : undefined,
  use: {
    baseURL,
    // Traces record request headers, including the session cookie. E2 keeps
    // screenshots only; locally the session belongs to a throwaway database.
    trace: e2 ? "off" : "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/, teardown: "teardown" },
    {
      name: "chromium",
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"], storageState: authFile },
    },
    {
      name: "teardown",
      testMatch: /auth\.teardown\.ts/,
      use: { storageState: authFile },
    },
  ],
  webServer: e2
    ? undefined
    : {
        command: `npm run start --workspace @paisa360/web -- --port ${port}`,
        url: `http://localhost:${port}/signin`,
        reuseExistingServer: false,
        timeout: 120_000,
        env: {
          PAISA360_API_ORIGIN: process.env.E2E_API_ORIGIN ?? "",
          PAISA360_WEB_ORIGIN: `http://localhost:${port}`,
        },
      },
});
