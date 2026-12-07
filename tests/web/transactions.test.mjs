import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  defaultMonth,
  describe,
  monthOptions,
  pageLink,
  readFilters,
  signedAmount,
  summaryQuery,
  transactionQuery,
} from "../../apps/web/src/app/(workspace)/transactions/transaction-view.ts";
import { renderPage, sendJson, startApp } from "./support/app-server.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const checking = id(1);
const card = id(2);
const rupees = id(3);
const salary = id(11);
const groceries = id(12);

function transaction(overrides) {
  return {
    id: id(100),
    account_id: checking,
    effective_date: "2026-11-28",
    kind: "expense",
    amount: "10.00000000",
    currency: "USD",
    merchant: "Synthetic merchant",
    category_id: null,
    category_overridden: false,
    observation_id: null,
    ...overrides,
  };
}

test("TC-FE-005 URL filters are validated and passed to the API", () => {
  const filters = readFilters(
    {
      month: "2026-10",
      account: checking,
      category: groceries,
      after: id(9),
    },
    "2026-11",
  );
  assert.deepEqual(filters, {
    month: "2026-10",
    account: checking,
    category: groceries,
    after: id(9),
  });
  assert.equal(
    transactionQuery(filters),
    `month=2026-10&account_id=${checking}&category_id=${groceries}&limit=50&after=${id(9)}`,
  );
  assert.equal(
    summaryQuery(filters),
    `month=2026-10&account_id=${checking}&category_id=${groceries}`,
  );
  assert.equal(
    pageLink(filters, id(8)),
    `/transactions?month=2026-10&account=${checking}&category=${groceries}&after=${id(8)}`,
  );
  assert.deepEqual(
    readFilters(
      {
        month: "2026-13",
        account: "../accounts",
        category: ["a", "b"],
        after: "x",
      },
      "2026-11",
    ),
    { month: "2026-11", account: "", category: "", after: "" },
  );
});

test("TC-FE-005 the default month is the latest with activity", () => {
  const months = [
    { month: "2026-10", currency: "USD" },
    { month: "2026-11", currency: "INR" },
    { month: "2026-09", currency: "USD" },
  ];
  assert.equal(defaultMonth(months, "2026-12-07"), "2026-11");
  assert.equal(defaultMonth([], "2026-12-07"), "2026-12");
  assert.deepEqual(
    monthOptions(months, "2026-11", "2026-12-07").map(({ label }) => label),
    ["December 2026", "November 2026", "October 2026", "September 2026"],
  );
});

test("TC-FE-005 amounts are signed by kind, and refunds show as money in", () => {
  assert.equal(
    signedAmount(transaction({ kind: "income", amount: "2450.00000000" })),
    "2450.00000000",
  );
  assert.equal(signedAmount(transaction({ amount: "82.40" })), "-82.40");
  assert.equal(signedAmount(transaction({ amount: "-10.00" })), "10.00");
  assert.equal(
    signedAmount(transaction({ amount: "0.00000000" })),
    "0.00000000",
  );
  assert.equal(
    signedAmount(transaction({ kind: "transfer", amount: "250.00" })),
    "250.00",
  );
  const names = {
    accounts: new Map([[checking, "Checking"]]),
    categories: new Map([[groceries, "Groceries"]]),
  };
  assert.deepEqual(
    describe(
      transaction({ category_id: groceries }),
      names.accounts,
      names.categories,
    ),
    {
      title: "Synthetic merchant",
      category: "Groceries",
      account: "Checking",
      positive: false,
    },
  );
  assert.deepEqual(
    describe(
      transaction({ kind: "transfer", merchant: null, account_id: card }),
      names.accounts,
      names.categories,
    ),
    {
      title: "Transfer",
      category: "Transfer",
      account: "Unknown account",
      positive: false,
    },
  );
  assert.equal(
    describe(
      transaction({ category_id: id(99) }),
      names.accounts,
      names.categories,
    ).category,
    "Uncategorized",
  );
});

// Rendering tests run the built app against a synthetic API. The session token chooses
// the scenario, and the API records the queries it receives.
const queries = new Map();
let app;

function account(accountId, name, currency, archived = null) {
  return {
    id: accountId,
    name,
    currency,
    kind: "asset",
    source: "manual",
    institution: null,
    connection_id: null,
    connection_status: null,
    archived_on: archived,
    balance: {
      amount: "0",
      source: "ledger",
      effective_at: null,
      observed_at: null,
      status: "fresh",
    },
  };
}

const november = [
  transaction({
    id: id(105),
    kind: "income",
    amount: "2450.00000000",
    merchant: "Payroll deposit",
    category_id: salary,
  }),
  transaction({
    id: id(104),
    account_id: card,
    effective_date: "2026-11-27",
    amount: "82.40000000",
    merchant: "Grocery store",
    category_id: groceries,
  }),
  transaction({
    id: id(103),
    account_id: card,
    effective_date: "2026-11-26",
    amount: "-10.00000000",
    merchant: "Grocery refund",
    category_id: groceries,
  }),
  transaction({
    id: id(102),
    effective_date: "2026-11-24",
    kind: "transfer",
    amount: "250.00000000",
    merchant: null,
  }),
  transaction({
    id: id(101),
    account_id: rupees,
    effective_date: "2026-11-20",
    amount: "500.00000000",
    currency: "INR",
    merchant: "Kirana store",
  }),
];

function respond(url, token) {
  if (token === "down" && url.pathname === "/api/v1/transactions") return null;
  if (url.pathname === "/api/v1/accounts") {
    return [
      account(checking, "Checking", "USD"),
      account(card, "Card", "USD"),
      account(rupees, "Rupees", "INR", "2026-11-30"),
    ];
  }
  if (url.pathname === "/api/v1/categories") {
    return [
      { id: salary, name: "Salary", kind: "income" },
      { id: groceries, name: "Groceries", kind: "expense" },
    ];
  }
  if (url.pathname === "/api/v1/transactions/summary") {
    if (token === "empty") return [];
    const all = [
      {
        month: "2026-10",
        currency: "USD",
        income: "0",
        expenses: "1200.00000000",
        transactions: 1,
      },
      {
        month: "2026-11",
        currency: "INR",
        income: "0",
        expenses: "500.00000000",
        transactions: 1,
      },
      {
        month: "2026-11",
        currency: "USD",
        income: "2450.00000000",
        expenses: "72.40000000",
        transactions: 3,
      },
    ];
    const month = url.searchParams.get("month");
    return month ? all.filter((row) => row.month === month) : all;
  }
  if (url.pathname === "/api/v1/transactions") {
    if (token === "empty") return [];
    if (token === "paged") {
      const rows = Array.from({ length: 51 }, (_, index) =>
        transaction({ id: id(1000 - index), merchant: `Purchase ${index}` }),
      );
      const start = url.searchParams.get("after")
        ? rows.findIndex(
            ({ id: rowId }) => rowId === url.searchParams.get("after"),
          ) + 1
        : 0;
      return rows.slice(start, start + 50);
    }
    return url.searchParams.get("month") === "2026-11" ? november : [];
  }
  return undefined;
}

before(async () => {
  app = await startApp((url, token, request, response) => {
    queries.set(token, [
      ...(queries.get(token) ?? []),
      `${url.pathname.replace("/api/v1/", "")}${url.search}`,
    ]);
    const body = respond(url, token);
    if (body === undefined) response.writeHead(404).end();
    else if (body === null) response.writeHead(503).end();
    else sendJson(response, body);
  });
});

after(() => app?.stop());

async function transactionsPage(token, search = "") {
  const { status, html } = await renderPage(
    app.base,
    `/transactions${search}`,
    token,
  );
  assert.equal(status, 200);
  return html;
}

test("TC-FE-005 the page shows the latest month's transactions and totals", async () => {
  const html = await transactionsPage("synthetic");
  assert.ok(
    queries.get("synthetic").includes("transactions?month=2026-11&limit=50"),
  );
  assert.ok(
    queries.get("synthetic").includes("transactions/summary?month=2026-11"),
  );
  assert.match(
    html,
    /<option value="2026-11" selected="">November 2026<\/option>/,
  );
  assert.match(html, /<option value="2026-10">October 2026<\/option>/);
  assert.match(
    html,
    /<h3>Payroll deposit<\/h3><p>Salary · <time dateTime="2026-11-28">Nov 28<\/time> · Checking/,
  );
  assert.match(html, /\+<span class="ui-money">\$2,450\.00/);
  assert.match(
    html,
    /Grocery store<\/h3><p>Groceries · <time[^>]*>Nov 27<\/time> · Card/,
  );
  assert.match(html, /<span class="ui-money">-\$82\.40/);
  assert.match(html, /Grocery refund[\s\S]*?\+<span class="ui-money">\$10\.00/);
  assert.match(html, /<h3>Transfer<\/h3><p>Transfer · /);
  assert.match(html, /<strong><span class="ui-money">\$250\.00/);
  assert.match(
    html,
    /Kirana store<\/h3><p>Uncategorized · [\s\S]*?· Rupees \(archived\)/,
  );
  assert.match(html, /-₹500\.00/);
  assert.match(html, /aria-label="November 2026 totals in USD"/);
  assert.match(html, /aria-label="November 2026 totals in INR"/);
  assert.match(
    html,
    /<dt>Spending<\/dt><dd><span class="ui-money">\$72\.40 USD/,
  );
  assert.match(html, /<dt>Transactions<\/dt><dd>3<\/dd>/);
  assert.doesNotMatch(html, /Coffee shop|Card repayment|4,900/);
  assert.doesNotMatch(html, /Next page|Back to newest/);
  for (const label of ["Account", "Month", "Category"]) {
    assert.ok(html.includes(`aria-label="${label}"`), label);
  }
  // The install manifest and document metadata that pwa.test.mjs checks on static pages.
  assert.match(html, /<title>Transactions \| Paisa360<\/title>/);
  assert.match(html, /<link rel="manifest" href="\/manifest.webmanifest"/);
  assert.match(html, /href="#workspace-content"[^>]*>Skip to content<\/a>/);
});

test("TC-FE-005 filters in the URL reach the API and stay selected", async () => {
  const html = await transactionsPage(
    "filtered",
    `?month=2026-10&account=${checking}&category=${groceries}&after=not-an-id`,
  );
  const expected = `month=2026-10&account_id=${checking}&category_id=${groceries}`;
  assert.ok(
    queries.get("filtered").includes(`transactions?${expected}&limit=50`),
  );
  assert.ok(
    queries.get("filtered").includes(`transactions/summary?${expected}`),
  );
  assert.match(
    html,
    new RegExp(`<option value="${checking}" selected="">Checking</option>`),
  );
  assert.match(
    html,
    new RegExp(`<option value="${groceries}" selected="">Groceries</option>`),
  );
  assert.match(html, /<optgroup label="Spending">/);
  assert.match(html, /No transactions found/);
});

test("TC-FE-005 pages follow the API cursor and keep the filters", async () => {
  const first = await transactionsPage("paged", "?month=2026-11");
  const next = `/transactions?month=2026-11&amp;after=${id(951)}`;
  assert.ok(first.includes(`href="${next}"`), "next page link");
  assert.doesNotMatch(first, /Back to newest/);
  const second = await transactionsPage(
    "paged",
    `?month=2026-11&after=${id(951)}`,
  );
  assert.ok(
    queries
      .get("paged")
      .includes(`transactions?month=2026-11&limit=50&after=${id(951)}`),
  );
  assert.match(second, /Purchase 50/);
  assert.match(
    second,
    /href="\/transactions\?month=2026-11"[^>]*>Back to newest/,
  );
  assert.doesNotMatch(second, /Next page/);
});

test("TC-FE-005 an API failure is shown without signing the owner out", async () => {
  const html = await transactionsPage("down");
  assert.match(html, /role="alert"><h2>Transactions are unavailable<\/h2>/);
});

test("TC-FE-005 a month without activity says so", async () => {
  const html = await transactionsPage("empty");
  assert.match(html, /No transactions found/);
  assert.match(html, /No income or spending in [A-Z][a-z]+ \d{4}\./);
});
