import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { test } from "node:test";

const output = new URL("../../apps/web/.next/server/app/", import.meta.url);
const workspace = new URL(
  "../../apps/web/src/app/(workspace)/",
  import.meta.url,
);
const screens = {
  budgets: [
    "Monthly budgets",
    "Category allocations",
    "Upcoming budget review",
  ],
  debts: [
    "Debt repayment",
    "Repayment strategy",
    "Projected balance unavailable",
    "APR history",
    "Compare forecasts",
    "Your debts",
  ],
  income: ["Income and payroll", "Payroll activity", "Payroll assumptions"],
  investments: ["Investments"],
  goals: ["Financial goals"],
  bills: ["Bills and subscriptions"],
  reports: [
    "Reports and analytics",
    "Spending by category",
    "Available reports",
  ],
  imports: [
    "Documents and imports",
    "Import financial records",
    "Import history",
  ],
  assistant: [
    "Financial assistant",
    "How can I help with your finances?",
    "No conversation yet.",
  ],
  settings: ["Settings", "General preferences", "Security and privacy"],
  "accounts/connect": [
    "Connect an account",
    "Connect with Plaid",
    "Plaid connections",
    "Add an account manually",
  ],
};

test("each workspace screen owns a page and stylesheet in its route folder", async () => {
  const folders = [
    ["(overview)/overview", "dashboard.css"],
    ["accounts", "accounts.css"],
    ["transactions", "transactions.css"],
    ...Object.keys(screens).map((route) => [
      route,
      `${route.split("/").at(-1)}.module.css`,
    ]),
  ];

  for (const [route, stylesheet] of folders) {
    const page = await stat(new URL(`${route}/page.tsx`, workspace));
    const style = await stat(new URL(`${route}/${stylesheet}`, workspace));
    assert.ok(page.isFile(), `${route}/page.tsx is a file`);
    assert.ok(style.isFile(), `${route}/${stylesheet} is a file`);
  }
});

test("each supplied design has a rendered route with its principal sections", async () => {
  for (const [route, [title, ...sections]] of Object.entries(screens)) {
    // These pages load owner data per request. finance-screens.test.mjs and the
    // other page tests render them against a synthetic API.
    const dynamic = [
      "budgets",
      "income",
      "investments",
      "goals",
      "bills",
      "reports",
      "imports",
    ];
    if (dynamic.includes(route)) {
      const manifest = JSON.parse(
        await readFile(new URL("../app-paths-manifest.json", output), "utf8"),
      );
      assert.ok(manifest[`/(workspace)/${route}/page`]);
      continue;
    }
    const html = await readFile(new URL(`${route}.html`, output), "utf8");
    const main = html.match(/<main\b[^>]*>(.*?)<\/main>/s)?.[1];
    assert.ok(main, `/${route} has a main region`);
    assert.ok(
      main.includes(`>${title}</h1>`),
      `/${route} has the expected heading`,
    );
    for (const marker of sections) {
      assert.ok(main.includes(marker), `/${route} renders ${marker}`);
    }
    assert.doesNotMatch(main, /\bdemo\b|illustrative data|simulate failure/i);
  }
});

test("the account connection screen offers Plaid and manual entry", async () => {
  const html = await readFile(new URL("accounts/connect.html", output), "utf8");
  assert.match(html, /href="\/accounts"[^>]*>Back to accounts<\/a>/);
  assert.match(
    html,
    /href="\/finance#manual-accounts"[^>]*>Add manual account<\/a>/,
  );
  const plaidButton = html.match(
    /<button([^>]*)>Continue with Plaid<\/button>/,
  );
  assert.ok(plaidButton);
  assert.doesNotMatch(plaidButton[1], /\bdisabled\b/);
});

test("the debt screen offers manual tracking while Plaid imports are off", async () => {
  const html = await readFile(new URL("debts.html", output), "utf8");
  assert.ok(html.includes("Plaid liability details are unavailable."));
  assert.match(
    html,
    /href="\/accounts#add-manual-account"[^>]*>Add a manual account<\/a>/,
  );
});
