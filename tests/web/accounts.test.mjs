import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  accountMetrics,
  accountNote,
  groupByCountry,
  isAccountId,
  parseManualAccount,
  parseName,
  resultFor,
} from "../../apps/web/src/app/(workspace)/accounts/account-view.ts";
import { renderPage, sendJson, startApp } from "./support/app-server.mjs";

const TODAY = "2026-12-07";
const valid = {
  name: "  Everyday checking ",
  kind: "asset",
  currency: "USD",
  openingBalance: "125.50",
  openedOn: "2026-11-01",
};

function summary(overrides) {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Synthetic account",
    currency: "USD",
    kind: "asset",
    source: "manual",
    institution: null,
    connection_id: null,
    connection_status: null,
    archived_on: null,
    ...overrides,
    balance: {
      amount: "100.00",
      source: "ledger",
      effective_at: null,
      observed_at: null,
      status: "fresh",
      ...overrides?.balance,
    },
  };
}

function plaid(name, status, balance) {
  return summary({
    id: `00000000-0000-4000-8000-${String(name.length).padStart(12, "0")}`,
    name,
    source: "plaid",
    institution: "Synthetic Bank",
    connection_id: "00000000-0000-4000-9000-000000000001",
    connection_status: status,
    balance: { source: "plaid", ...balance },
  });
}

test("TC-FE-002 manual account input is validated as the API validates it", () => {
  const parsed = parseManualAccount(valid, TODAY);
  assert.deepEqual(parsed, {
    ok: true,
    input: { ...valid, name: "Everyday checking" },
  });
  for (const [field, value] of [
    ["name", " "],
    ["name", "x".repeat(201)],
    ["kind", "equity"],
    ["currency", "EUR"],
    ["openingBalance", "1e3"],
    ["openingBalance", "1.123456789"],
    ["openingBalance", "12345678901234567"],
    ["openedOn", "2026-02-30"],
    ["openedOn", "2026-12-08"],
    ["name", 42],
  ]) {
    const result = parseManualAccount({ ...valid, [field]: value }, TODAY);
    assert.equal(result.ok, false, `${field}=${value}`);
    assert.ok(result.errors[field], `${field}=${value} has an error`);
  }
  assert.equal(
    parseManualAccount({ ...valid, openingBalance: "-5" }, TODAY).ok,
    true,
  );
  const owed = parseManualAccount(
    { ...valid, kind: "liability", openingBalance: "-5" },
    TODAY,
  );
  assert.match(owed.errors.openingBalance, /positive/);
  assert.equal(parseManualAccount(null, TODAY).ok, false);
  assert.equal(parseManualAccount("not an object", TODAY).ok, false);
  assert.deepEqual(parseName(" Savings "), { ok: true, name: "Savings" });
  assert.equal(parseName(undefined).ok, false);
  assert.equal(isAccountId("00000000-0000-4000-8000-000000000001"), true);
  assert.equal(isAccountId("../manual-accounts"), false);
  assert.equal(isAccountId(7), false);
});

test("TC-FE-002 API answers map to results the dialog can show", () => {
  assert.deepEqual(resultFor(201), { ok: true });
  assert.deepEqual(resultFor(401), { ok: false, reason: "session" });
  assert.deepEqual(resultFor(404), { ok: false, reason: "missing" });
  assert.deepEqual(resultFor(422), { ok: false, reason: "invalid" });
  assert.deepEqual(resultFor(503), { ok: false, reason: "unavailable" });
  assert.deepEqual(resultFor(null), { ok: false, reason: "unavailable" });
});

test("TC-FE-003 notes show each balance's source, freshness and connection", () => {
  assert.deepEqual(accountNote(summary({ kind: "liability" })), {
    text: "Manual · Liability",
    attention: false,
  });
  const date = "2026-12-07T01:30:00Z";
  assert.deepEqual(
    accountNote(plaid("Fresh", "connected", { effective_at: date })),
    {
      text: "Synthetic Bank · Connected · Balance as of Dec 7, 2026",
      attention: false,
    },
  );
  assert.deepEqual(
    accountNote(
      plaid("Stale", "repair_required", {
        effective_at: date,
        status: "stale",
      }),
    ),
    {
      text: "Synthetic Bank · Needs repair · Balance from Dec 7, 2026, may be out of date",
      attention: true,
    },
  );
  assert.deepEqual(
    accountNote(
      plaid("Gone", "disconnected", { amount: null, status: "missing" }),
    ),
    {
      text: "Synthetic Bank · Disconnected · Balance unavailable",
      attention: true,
    },
  );
});

test("TC-FE-002 accounts group by country and count what needs attention", () => {
  const accounts = [
    summary({ id: "00000000-0000-4000-8000-00000000000b", name: "zeta" }),
    summary({ name: "Rupee savings", currency: "INR" }),
    summary({ id: "00000000-0000-4000-8000-00000000000a", name: "Alpha" }),
    plaid("Card", "connected", { effective_at: "2026-12-07T00:00:00Z" }),
    plaid("Brokerage", "disconnected", { amount: null, status: "missing" }),
  ];
  assert.deepEqual(
    groupByCountry(accounts).map(({ country, accounts: group }) => [
      country,
      group.map(({ name }) => name),
    ]),
    [
      ["United States", ["Alpha", "Brokerage", "Card", "zeta"]],
      ["India", ["Rupee savings"]],
    ],
  );
  assert.deepEqual(groupByCountry([]), []);
  assert.deepEqual(accountMetrics(accounts), {
    total: 5,
    institutions: 1,
    attention: 1,
  });
});

// The rendering tests run the built app against a synthetic API. The session token
// chooses the scenario.
const pages = new Map();

function synthetic(token, after) {
  if (token === "down") return null;
  if (token === "empty") return [];
  if (token === "zero") {
    // A balance spent down to zero, as the API sends it now and as it did before PFA1-132.
    return [
      summary({ name: "Spent wallet", balance: { amount: "0.00000000" } }),
      summary({
        id: "00000000-0000-4000-8000-000000000002",
        name: "Paid-off card",
        kind: "liability",
        balance: { amount: "0E-8" },
      }),
    ];
  }
  if (token === "many") {
    const rows = Array.from({ length: 101 }, (_, index) =>
      summary({
        id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        name: `Synthetic account ${String(index).padStart(3, "0")}`,
      }),
    );
    const start = after ? rows.findIndex(({ id }) => id === after) + 1 : 0;
    return rows.slice(start, start + 100);
  }
  return [
    summary({
      name: "Manual checking",
      balance: { amount: "1234.56000000" },
    }),
    summary({
      id: "00000000-0000-4000-8000-000000000002",
      name: "Home loan",
      currency: "INR",
      kind: "liability",
      balance: { amount: "50000.00000000" },
    }),
    plaid("Plaid checking", "connected", {
      amount: "980.10000000",
      effective_at: "2026-12-07T01:30:00Z",
    }),
    plaid("Plaid savings card", "repair_required", {
      amount: "75.00000000",
      effective_at: "2026-12-01T00:00:00Z",
      status: "stale",
    }),
    plaid("Plaid brokerage account", "disconnected", {
      amount: null,
      status: "missing",
    }),
  ];
}

let app;

before(async () => {
  app = await startApp((url, token, request, response) => {
    if (url.pathname !== "/api/v1/accounts" || request.method !== "GET") {
      response.writeHead(404).end();
      return;
    }
    pages.set(token, [...(pages.get(token) ?? []), url.search]);
    const rows = synthetic(token, url.searchParams.get("after"));
    if (rows === null) response.writeHead(503).end();
    else sendJson(response, rows);
  });
});

after(() => app?.stop());

async function accountsPage(token) {
  const { status, html } = await renderPage(app.base, "/accounts", token);
  assert.equal(status, 200);
  return html;
}

test("TC-FE-002 the page lists manual and linked accounts from the API", async () => {
  const html = await accountsPage("synthetic");
  for (const name of [
    "Manual checking",
    "Home loan",
    "Plaid checking",
    "Plaid savings card",
    "Plaid brokerage account",
  ]) {
    assert.ok(html.includes(name), name);
  }
  assert.doesNotMatch(html, /Checking •• 4821|demo-bank|8,450/);
  assert.match(html, /<h2[^>]*>United States<\/h2>/);
  assert.match(html, /<h2[^>]*>India<\/h2>/);
  assert.match(html, /\$1,234\.56/);
  assert.match(html, /₹50,000\.00/);
  assert.match(html, /Manual · Liability/);
  assert.ok(
    html.includes("Synthetic Bank · Connected · Balance as of Dec 7, 2026"),
  );
  assert.ok(html.includes("Synthetic Bank · Needs repair · Balance from"));
  assert.ok(html.includes("Disconnected · Balance unavailable"));
  assert.match(html, /aria-label="Reconnect Synthetic Bank"[^>]*>Reconnect</);
  assert.match(html, /aria-label="Actions for Manual checking"/);
  assert.doesNotMatch(html, /aria-label="Actions for Plaid/);
  assert.match(
    html,
    /<dt[^>]*>Active accounts<\/dt><dd[^>]*>5<\/dd>.*<dt[^>]*>Linked institutions<\/dt><dd[^>]*>1<\/dd>.*<dt[^>]*>Need attention<\/dt><dd[^>]*>2<\/dd>/s,
  );
  // A shadcn/ui dialog renders only when opened; the end-to-end tests check it.
  assert.doesNotMatch(html, /<dialog/);
  // The install manifest and document metadata that pwa.test.mjs checks on static pages.
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>Accounts \| Paisa360<\/title>/);
  assert.match(html, /<link rel="manifest" href="\/manifest.webmanifest"/);
  assert.match(html, /<meta name="theme-color" content="#126b57"/);
  assert.match(html, /href="#workspace-content"[^>]*>Skip to content<\/a>/);
  assert.match(html, /aria-current="page"[^>]*>Accounts<\/a>/);
});

test("TC-FE-002 the page follows the API cursor past the first 100 accounts", async () => {
  const html = await accountsPage("many");
  assert.ok(html.includes("Synthetic account 000"));
  assert.ok(html.includes("Synthetic account 100"));
  assert.deepEqual(pages.get("many"), [
    "?limit=100",
    "?limit=100&after=00000000-0000-4000-8000-000000000099",
  ]);
});

test("TC-FE-003 an API failure is shown without signing the owner out", async () => {
  const html = await accountsPage("down");
  assert.match(
    html,
    /role="alert"[^>]*>.*?<h2[^>]*>Accounts are unavailable<\/h2>/,
  );
  assert.doesNotMatch(html, /Add manual account/);
});

test("TC-FE-002 an owner without accounts sees how to start", async () => {
  const html = await accountsPage("empty");
  assert.match(html, /No active accounts/);
  assert.match(html, /Add manual account/);
});

test("PFA1-132 a zero balance shows as zero, never as unavailable", async () => {
  const html = await accountsPage("zero");
  assert.match(html, /Spent wallet[\s\S]*?<span class="tabular-nums">\$0\.00 /);
  assert.match(
    html,
    /Paid-off card[\s\S]*?<span class="tabular-nums">\$0\.00 /,
  );
  // What the owner sees. The client component's props still carry the API's value.
  const visible = html.replace(/<script\b[\s\S]*?<\/script>/g, "");
  assert.doesNotMatch(visible, /Unavailable|0E-8/);
});
