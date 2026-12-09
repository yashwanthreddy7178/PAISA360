import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const build = new URL("../../apps/web/.next/server/app/", import.meta.url);
const destinations = {
  overview: "Overview",
  accounts: "Accounts",
  transactions: "Transactions",
  budgets: "Budgets",
  debts: "Debts",
  income: "Income",
  investments: "Investments",
  goals: "Goals",
  bills: "Bills",
  reports: "Reports",
  imports: "Documents",
  assistant: "AI Assistant",
  settings: "Settings",
};

test("each workspace destination is rendered with the matching current link", async () => {
  for (const [section, label] of Object.entries(destinations)) {
    // These pages load owner data per request, so the build has no static HTML.
    const dynamic = [
      "overview",
      "accounts",
      "transactions",
      "budgets",
      "debts",
      "income",
      "reports",
      "imports",
      "investments",
      "goals",
      "bills",
    ];
    if (dynamic.includes(section)) continue;
    const html = await readFile(new URL(`${section}.html`, build), "utf8");
    const sidebar = html.match(
      /<aside[^>]*data-slot="workspace-sidebar"[^>]*>.*?<\/aside>/,
    )?.[0];
    assert.ok(sidebar, `${section} has a sidebar`);
    assert.deepEqual(
      [
        ...sidebar.matchAll(/<a\b[^>]*aria-current="page"[^>]*>([^<]+)<\/a>/g),
      ].map(([, currentLabel]) => currentLabel),
      [label],
    );
    for (const id of Object.keys(destinations)) {
      assert.ok(sidebar.includes(`href="/${id}"`), `${section} links to ${id}`);
    }
    // PFA1-131: the Financial workspace page is gone.
    assert.ok(
      !html.includes('href="/finance"'),
      `${section} has no /finance link`,
    );
  }
});
