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
      "accounts",
      "transactions",
      "investments",
      "goals",
      "bills",
    ];
    if (dynamic.includes(section)) continue;
    const html = await readFile(new URL(`${section}.html`, build), "utf8");
    const sidebar = html.match(
      /<aside class="workspace-sidebar">.*?<\/aside>/,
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
  }
});

test("the home route exposes a skip link and mobile navigation disclosure", async () => {
  const home = await readFile(new URL("index.html", build), "utf8");
  assert.match(home, /href="#workspace-content"[^>]*>Skip to content<\/a>/);
  assert.match(home, /<main id="workspace-content"[^>]*tabindex="-1"/i);
  const mobile = home.match(
    /<nav[^>]*class="workspace-mobile-nav">.*?<\/nav>/,
  )?.[0];
  assert.ok(mobile);
  assert.match(mobile, /aria-current="page"[^>]*>Home<\/a>/);
  assert.match(mobile, /popovertarget="workspace-more"[^>]*>More<\/button>/i);
  assert.match(mobile, /id="workspace-more" popover="auto"/);
  assert.match(mobile, /href="\/imports"[^>]*>Documents<\/a>/);
});
