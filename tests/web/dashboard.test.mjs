import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  barHeights,
  cashFlow,
  chartStart,
  countryTotals,
  incompleteAccounts,
  otherCurrencies,
  readCurrency,
  savings,
  subtractDecimal,
  sumDecimals,
} from "../../apps/web/src/app/(workspace)/(overview)/overview/overview-view.ts";
import { plainDecimal } from "../../apps/web/src/lib/decimal.ts";
import { renderPage, sendJson, startApp } from "./support/app-server.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function line(overrides) {
  return {
    account_id: id(1),
    name: "Checking",
    currency: "USD",
    kind: "asset",
    amount: "100.00000000",
    source: "ledger",
    effective_at: null,
    observed_at: null,
    status: "fresh",
    valued_amount: "100.00000000",
    fx: null,
    ...overrides,
  };
}

test("TC-FE-002 decimal arithmetic is exact and never rounds", () => {
  assert.equal(sumDecimals(["0.1", "0.2"]), "0.3");
  assert.equal(
    sumDecimals(["2450.00000000", "-1282.40000000"]),
    "1167.60000000",
  );
  assert.equal(subtractDecimal("0", "75.5"), "-75.5");
  assert.equal(subtractDecimal("-1", "-1"), "0");
  assert.equal(
    sumDecimals(["9007199254740993.123456789", "1"]),
    "9007199254740994.123456789",
  );
  assert.throws(() => sumDecimals(["1e3"]));
  assert.throws(() => sumDecimals(["1,000"]));
  assert.equal(readCurrency({ currency: "INR" }), "INR");
  assert.equal(readCurrency({ currency: "EUR" }), "USD");
});

test("PFA1-132 values in exponent form from older API responses are read exactly", () => {
  for (const [value, plain] of [
    ["0E-8", "0.00000000"],
    ["-0E-8", "-0.00000000"],
    ["1E+2", "100"],
    ["0E+2", "0"],
    // Only Python's form is read: upper-case E with a sign.
    ["1e3", "1e3"],
    ["1E3", "1E3"],
    ["1.5E-7", "0.00000015"],
    ["1.25E+1", "12.5"],
    ["12.50", "12.50"],
    ["not a number", "not a number"],
  ]) {
    assert.equal(plainDecimal(value), plain, value);
  }
  assert.equal(sumDecimals(["0E-8", "12.5"]), "12.50000000");
  assert.equal(subtractDecimal("100", "1E+2"), "0");
  assert.throws(() => sumDecimals(["1E+1000"]));
});

test("TC-FE-002 savings and net worth completeness follow the API", () => {
  assert.equal(savings({ income: "2450.00", expenses: "1282.40" }), "1167.60");
  assert.equal(savings({ income: null, expenses: "10" }), null);
  assert.deepEqual(
    incompleteAccounts({
      accounts: [
        line({}),
        line({ name: "Brokerage", valued_amount: null }),
        line({ name: "Plaid other", kind: null }),
      ],
    }),
    ["Brokerage", "Plaid other"],
  );
  assert.deepEqual(
    countryTotals([
      line({ amount: "21400.00" }),
      line({ name: "Card", kind: "liability", amount: "9050.00" }),
      line({ name: "Missing", amount: null }),
      line({ name: "Rupees", currency: "INR", amount: "50000" }),
    ]),
    [
      {
        country: "United States",
        currency: "USD",
        accounts: 3,
        uncounted: 1,
        total: "12350.00",
      },
      {
        country: "India",
        currency: "INR",
        accounts: 1,
        uncounted: 0,
        total: "50000",
      },
    ],
  );
});

test("TC-FE-001 the cash flow covers 12 months of the reporting currency", () => {
  const months = cashFlow(
    [
      {
        month: "2026-12",
        currency: "USD",
        income: "2450",
        expenses: "1282.40",
      },
      { month: "2026-11", currency: "USD", income: "0", expenses: "100" },
      { month: "2026-11", currency: "INR", income: "0", expenses: "500" },
    ],
    "USD",
    "2026-12-07",
  );
  assert.equal(months.length, 12);
  assert.equal(months[0].month, "2026-01");
  assert.deepEqual(months.at(-1), {
    month: "2026-12",
    short: "Dec",
    label: "December 2026",
    net: "1167.60",
  });
  assert.equal(months.at(-2).net, "-100");
  assert.equal(months[5].net, "0");
  assert.equal(chartStart("2026-12-07"), "2026-01-01");
  assert.equal(chartStart("2026-03-31"), "2025-04-01");
  assert.deepEqual(
    otherCurrencies([{ currency: "USD" }, { currency: "INR" }], "USD"),
    ["INR"],
  );
  assert.deepEqual(barHeights(["50", "-100", "0"]), [50, 100, 0]);
  assert.deepEqual(barHeights(["0", "0"]), [0, 0]);
});

// Rendering tests run the built app against a synthetic API. The session token chooses
// the scenario, and the API records the queries it receives.
const today = new Date().toISOString().slice(0, 10);
const thisMonth = today.slice(0, 7);
const lastMonth = cashFlow([], "USD", today).at(-2).month;
const queries = new Map();
let app;

function netWorth(token, currency) {
  if (token === "incomplete") {
    return {
      as_of: today,
      currency,
      assets: null,
      liabilities: null,
      net_worth: null,
      complete: false,
      accounts: [
        line({}),
        line({
          account_id: id(4),
          name: "Brokerage",
          amount: null,
          valued_amount: null,
          status: "missing",
        }),
        line({ account_id: id(5), name: "Plaid other", kind: null }),
      ],
    };
  }
  const accounts =
    token === "empty"
      ? []
      : [
          line({ amount: "21400.00000000", valued_amount: "21400.00000000" }),
          line({
            account_id: id(2),
            name: "Card",
            kind: "liability",
            amount: "9050.00000000",
            valued_amount: "9050.00000000",
          }),
          line({
            account_id: id(3),
            name: "Rupees",
            currency: "INR",
            amount: "50000.00000000",
            valued_amount: "600.00000000",
          }),
        ];
  return {
    as_of: today,
    currency,
    assets: "22000.00000000",
    liabilities: "9050.00000000",
    net_worth: "12950.00000000",
    complete: true,
    accounts,
  };
}

function respond(url, token) {
  const path = url.pathname.replace("/api/v1/", "");
  if (path === "dashboard") {
    if (token === "down") return null;
    const currency = url.searchParams.get("currency");
    const closing = netWorth(token, currency);
    return {
      report: {
        start: `${thisMonth}-01`,
        end_exclusive: today,
        currency,
        income: token === "incomplete" ? null : "2450.00000000",
        expenses: "1282.40000000",
        expected_payroll: {},
        categories: [],
        opening_net_worth: closing,
        closing_net_worth: closing,
      },
      upcoming_bills:
        token === "empty"
          ? []
          : [
              {
                account_id: id(1),
                merchant: "Electric utility",
                currency: "USD",
                amount: "96.00000000",
                next_on: today,
              },
            ],
    };
  }
  if (path === "transactions") {
    if (token === "empty") return [];
    return [
      {
        id: id(21),
        account_id: id(1),
        effective_date: today,
        kind: "income",
        amount: "2450.00000000",
        currency: "USD",
        merchant: "Payroll deposit",
        category_id: id(31),
        category_overridden: false,
        observation_id: null,
      },
      {
        id: id(22),
        account_id: id(2),
        effective_date: today,
        kind: "expense",
        amount: "82.40000000",
        currency: "USD",
        merchant: "Grocery store",
        category_id: null,
        category_overridden: false,
        observation_id: null,
      },
    ];
  }
  if (path === "categories")
    return [{ id: id(31), name: "Salary", kind: "income" }];
  if (path === "transactions/summary") {
    if (token === "empty") return [];
    return [
      {
        month: lastMonth,
        currency: "INR",
        income: "0",
        expenses: "500",
        transactions: 1,
      },
      {
        month: lastMonth,
        currency: "USD",
        income: "0",
        expenses: "100.00000000",
        transactions: 1,
      },
      {
        month: thisMonth,
        currency: "USD",
        income: "2450.00000000",
        expenses: "1282.40000000",
        transactions: 2,
      },
    ];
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

async function overview(token, path = "/overview") {
  const { status, html } = await renderPage(app.base, path, token);
  assert.equal(status, 200);
  return html;
}

test("TC-FE-002 the overview shows the API's net worth, savings, accounts and payments", async () => {
  const html = await overview("synthetic");
  assert.ok(queries.get("synthetic").includes("dashboard?currency=USD"));
  assert.ok(queries.get("synthetic").includes("transactions?limit=5"));
  assert.ok(
    queries
      .get("synthetic")
      .includes(`transactions/summary?start=${chartStart(today)}&end=${today}`),
  );
  assert.match(
    html,
    /<dt[^>]*>Net worth<\/dt><dd[^>]*><span class="tabular-nums">\$12,950\.00 USD/,
  );
  assert.match(
    html,
    /<dt[^>]*>Total assets<\/dt><dd[^>]*><span class="tabular-nums">\$22,000\.00 USD/,
  );
  assert.match(
    html,
    /<dt[^>]*>Total liabilities<\/dt><dd[^>]*><span class="tabular-nums">\$9,050\.00 USD/,
  );
  assert.match(
    html,
    /<dt[^>]*>Savings this month<\/dt><dd[^>]*><span class="tabular-nums">\$1,167\.60 USD/,
  );
  assert.doesNotMatch(html, /Net worth is incomplete/);
  assert.match(
    html,
    /<dt[^>]*>United States<\/dt><dd[^>]*><span class="tabular-nums">\$12,350\.00 USD/,
  );
  assert.match(
    html,
    /<dt[^>]*>India<\/dt><dd[^>]*><span class="tabular-nums">₹50,000\.00 INR/,
  );
  assert.match(html, new RegExp(`<time dateTime="${today}">`));
  assert.match(html, /<strong>Payroll deposit<\/strong><p[^>]*>Salary · /);
  assert.match(html, /\+<span class="tabular-nums">\$2,450\.00 USD/);
  assert.match(html, /<strong>Grocery store<\/strong><p[^>]*>Uncategorized · /);
  assert.match(html, /-\$82\.40 USD/);
  assert.match(
    html,
    /Electric utility<\/dt><dd[^>]*><span class="tabular-nums">\$96\.00 USD/,
  );
  assert.match(html, /href="\/bills"[^>]*>View payment calendar<\/a>/);
  assert.match(html, /href="\/transactions"[^>]*>View all transactions<\/a>/);
  assert.match(html, /<a aria-current="true" href="\?currency=USD">USD<\/a>/);
  assert.match(html, /INR activity isn(?:&#x27;|')t included/);
  assert.doesNotMatch(
    html,
    /Additional account balance|November 2026 preview|1,590/,
  );
  assert.match(html, /data-slot="cash-flow-chart"[^>]*aria-hidden="true"/);
  // The values are in the page's HTML, but hidden until the owner opens them.
  const [, values, table] =
    html.match(
      /View monthly cash flow values<\/button>(<div[^>]*data-slot="collapsible-content"[^>]*>)(.*?<\/table>)/,
    ) ?? [];
  assert.ok(table);
  assert.match(values, /data-state="closed"/);
  assert.match(values, /data-\[state=closed\]:hidden/);
  assert.match(
    table,
    /<caption[^>]*>Monthly net cash flow of USD accounts<\/caption>/,
  );
  assert.equal([...table.matchAll(/scope="row"/g)].length, 12);
  assert.match(table, /\$1,167\.60 USD<\/span><\/td><\/tr><\/tbody>/);
  assert.match(table, /-\$100\.00 USD/);
});

test("TC-FE-002 the reporting currency comes from the URL", async () => {
  const html = await overview("inr", "/overview?currency=INR");
  assert.ok(queries.get("inr").includes("dashboard?currency=INR"));
  assert.match(html, /<a aria-current="true" href="\?currency=INR">INR<\/a>/);
  assert.match(
    html,
    /<dt[^>]*>Net worth<\/dt><dd[^>]*><span class="tabular-nums">₹12,950\.00 INR/,
  );
  assert.match(html, /USD activity isn(?:&#x27;|')t included/);
});

test("TC-FE-003 an incomplete net worth names the accounts behind it", async () => {
  const html = await overview("incomplete");
  assert.match(
    html,
    /<dt[^>]*>Net worth<\/dt><dd[^>]*><span class="tabular-nums">Unavailable/,
  );
  assert.match(
    html,
    /<dt[^>]*>Savings this month<\/dt><dd[^>]*><span class="tabular-nums">Unavailable/,
  );
  assert.match(html, /Net worth is incomplete\. [^<]*Brokerage, Plaid other\./);
  assert.match(html, /2 accounts without a balance or type/);
});

test("TC-FE-002 a new owner sees how to start instead of zeros", async () => {
  const html = await overview("empty");
  assert.match(html, /Nothing to show yet/);
  assert.match(html, /href="\/accounts\/connect"[^>]*>Connect account/);
  assert.doesNotMatch(html, /\$0\.00/);
});

test("TC-FE-003 an API failure is shown without signing the owner out", async () => {
  const html = await overview("down");
  assert.match(
    html,
    /role="alert"[^>]*>.*?<h2[^>]*>Your overview is unavailable<\/h2>/,
  );
});

test("the home route shows the overview with a skip link and mobile navigation", async () => {
  const home = await overview("synthetic", "/");
  assert.match(home, /<dt[^>]*>Net worth<\/dt>/);
  assert.match(home, /<title>Paisa360<\/title>/);
  assert.match(home, /<link rel="manifest" href="\/manifest.webmanifest"/);
  assert.match(home, /<meta name="theme-color" content="#126b57"/);
  assert.match(home, /href="#workspace-content"[^>]*>Skip to content<\/a>/);
  assert.match(home, /<main id="workspace-content"[^>]*tabindex="-1"/i);
  const mobile = home.match(
    /<nav[^>]*data-slot="workspace-mobile-nav"[^>]*>.*?<\/nav>/,
  )?.[0];
  assert.ok(mobile);
  assert.match(mobile, /aria-current="page"[^>]*>Home<\/a>/);
  // The More menu is a shadcn/ui popover, rendered when opened. The end-to-end tests
  // open it.
  assert.match(mobile, /aria-haspopup="dialog"[^>]*>More<\/button>/);
});
