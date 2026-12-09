import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  compareDecimal,
  negateDecimal,
  percentage,
  sumDecimals,
} from "../../apps/web/src/lib/decimal.ts";
import {
  monthLabel,
  monthRange,
  readMonth,
  shiftMonth,
} from "../../apps/web/src/lib/months.ts";
import {
  barValue,
  budgetTotals,
  categoryProgress,
  needsReview,
} from "../../apps/web/src/app/(workspace)/budgets/budget-view.ts";
import {
  deductions,
  incomeTotals,
  payStatus,
} from "../../apps/web/src/app/(workspace)/income/income-view.ts";
import {
  isEmpty,
  netCashFlow,
  savingsRate,
  spendingByCategory,
} from "../../apps/web/src/app/(workspace)/reports/report-view.ts";
import {
  renderPage,
  sendJson,
  sessionCookie,
  startApp,
} from "./support/app-server.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const today = new Date().toISOString().slice(0, 10);
const thisMonth = today.slice(0, 7);
function addDays(days) {
  return new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function budget(overrides) {
  return {
    category_id: id(1),
    category: "Housing",
    currency: "USD",
    month: `${thisMonth}-01`,
    planned: "1000.00000000",
    actual: "0",
    carried: "0",
    variance: "1000.00000000",
    rollover: false,
    ...overrides,
  };
}

function pay(overrides) {
  return {
    id: id(50),
    account_id: id(9),
    period_start: addDays(-20),
    period_end: addDays(-6),
    expected_on: addDays(-5),
    received_on: null,
    gross: "2800.00000000",
    deductions: [
      { name: "Tax", amount: "300.00" },
      { name: "Retirement", amount: "50.00" },
    ],
    net: "2450.00000000",
    currency: "USD",
    ...overrides,
  };
}

function netWorth(overrides) {
  return {
    as_of: "2026-11-30",
    currency: "USD",
    assets: "22000.00000000",
    liabilities: "9050.00000000",
    net_worth: "12950.00000000",
    complete: true,
    accounts: [
      {
        account_id: id(9),
        name: "Checking",
        currency: "USD",
        kind: "asset",
        amount: "22000.00000000",
        source: "ledger",
        effective_at: null,
        observed_at: null,
        status: "fresh",
        valued_amount: "22000.00000000",
        fx: null,
      },
    ],
    ...overrides,
  };
}

function activity(category, name, amount, overrides = {}) {
  return {
    category_id: category,
    category: name,
    kind: "expense",
    currency: "USD",
    amount,
    valued_amount: amount,
    sources: ["ledger"],
    quotes: [],
    ...overrides,
  };
}

function report(overrides) {
  return {
    start: "2026-11-01",
    end_exclusive: "2026-12-01",
    currency: "USD",
    income: "4900.00000000",
    expenses: "3210.00000000",
    expected_payroll: {},
    categories: [
      activity(id(1), "Housing", "1200.00000000"),
      activity(id(2), "Groceries", "360.00000000"),
      activity(id(2), "Groceries", "40.00000000", { currency: "INR" }),
      activity(null, null, "1610.00000000"),
      activity(id(3), "Salary", "4900.00000000", { kind: "income" }),
    ],
    opening_net_worth: netWorth(),
    closing_net_worth: netWorth(),
    ...overrides,
  };
}

test("TC-FE-002 decimal comparisons and percentages are exact", () => {
  assert.equal(compareDecimal("10.5", "10.50000000"), 0);
  assert.equal(compareDecimal("-1", "0"), -1);
  assert.equal(compareDecimal("100", "99.99999999"), 1);
  assert.equal(negateDecimal("-0.10"), "0.10");
  assert.equal(sumDecimals(["0"]), "0");
  assert.equal(percentage("1", "3", 1), "33.3");
  assert.equal(percentage("2", "3", 1), "66.7");
  assert.equal(percentage("1", "8", 0), "13");
  assert.equal(percentage("-1", "8", 0), "-13");
  assert.equal(percentage("1690", "4900", 1), "34.5");
  assert.equal(percentage("5", "0"), null);
});

test("TC-FE-002 months move across years and bound the API's date range", () => {
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.deepEqual(monthRange("2026-12"), {
    start: "2026-12-01",
    end: "2027-01-01",
  });
  assert.equal(monthLabel("2026-11"), "November 2026");
  assert.equal(readMonth("2026-13", "2026-12"), "2026-12");
  assert.equal(readMonth(["2026-11"], "2026-12"), "2026-12");
});

test("TC-FE-006 budgets add rollover and flag categories near or over the limit", () => {
  const over = budget({
    actual: "1300.00000000",
    variance: "-300.00000000",
  });
  const near = budget({
    category_id: id(2),
    category: "Groceries",
    planned: "400",
    carried: "100",
    actual: "425",
    variance: "75",
    rollover: true,
  });
  const within = budget({
    category_id: id(3),
    category: "Transport",
    actual: "140",
    variance: "860",
  });
  assert.deepEqual(categoryProgress(over), {
    available: "1000.00000000",
    used: "130",
    status: "over",
    over: "300.00000000",
  });
  assert.equal(categoryProgress(near).available, "500");
  assert.equal(categoryProgress(near).used, "85");
  assert.equal(categoryProgress(near).status, "near");
  assert.equal(categoryProgress(within).status, "within");
  assert.deepEqual(
    needsReview([within, near, over]).map(({ budget: b }) => b.category),
    ["Housing", "Groceries"],
  );
  assert.deepEqual(
    budgetTotals([over, near, within, budget({ currency: "INR" })]),
    [
      {
        currency: "USD",
        count: 3,
        planned: "2400.00000000",
        carried: "100",
        spent: "1865.00000000",
        remaining: "635.00000000",
      },
      {
        currency: "INR",
        count: 1,
        planned: "1000.00000000",
        carried: "0",
        spent: "0",
        remaining: "1000.00000000",
      },
    ],
  );
  assert.equal(barValue("130"), 100);
  assert.equal(barValue(null), 0);
});

test("TC-FE-006 payroll separates received, pending and the next paycheck", () => {
  const received = pay({ id: id(51), received_on: today });
  const overdue = pay({ id: id(52) });
  const upcoming = pay({ id: id(53), expected_on: addDays(9) });
  assert.equal(payStatus(received, today), "received");
  assert.equal(payStatus(overdue, today), "overdue");
  assert.equal(payStatus(upcoming, today), "expected");
  assert.equal(deductions(overdue), "350.00");
  assert.deepEqual(incomeTotals([received, overdue, upcoming], today), [
    {
      currency: "USD",
      count: 3,
      received: "2450.00000000",
      pending: "4900.00000000",
      next: upcoming,
    },
  ]);
  assert.equal(incomeTotals([overdue], today)[0].next, overdue);
});

test("TC-FE-007 reports derive cash flow, savings rate and category spending", () => {
  const data = report();
  assert.equal(netCashFlow(data), "1690.00000000");
  assert.equal(savingsRate(data), "34.5");
  assert.deepEqual(spendingByCategory(data), [
    { name: "Uncategorized", amount: "1610.00000000", share: "50" },
    { name: "Housing", amount: "1200.00000000", share: "37" },
    { name: "Groceries", amount: "400.00000000", share: "12" },
  ]);
  const missing = report({
    expenses: null,
    categories: [
      activity(id(2), "Groceries", "360"),
      activity(id(2), "Groceries", "40", {
        currency: "INR",
        valued_amount: null,
      }),
    ],
  });
  assert.equal(netCashFlow(missing), null);
  assert.equal(savingsRate(missing), null);
  assert.deepEqual(spendingByCategory(missing), [
    { name: "Groceries", amount: null, share: null },
  ]);
  assert.equal(savingsRate(report({ income: "0" })), null);
  assert.equal(
    isEmpty(
      report({ categories: [], closing_net_worth: netWorth({ accounts: [] }) }),
    ),
    true,
  );
});

// Rendering tests run the built app against a synthetic API. The session token chooses
// the scenario, and the API records the queries it receives.
const queries = new Map();
let app;

function respond(url, token) {
  const path = url.pathname.replace("/api/v1/", "");
  if (token === "down") return null;
  if (path === "budgets") {
    if (token === "empty") return [];
    return [
      budget({ actual: "1300.00000000", variance: "-300.00000000" }),
      budget({
        category_id: id(2),
        category: "Groceries",
        planned: "400.00000000",
        carried: "100.00000000",
        actual: "425.00000000",
        variance: "75.00000000",
        rollover: true,
      }),
      budget({
        category_id: id(3),
        category: "Transport",
        planned: "300.00000000",
        actual: "140.00000000",
        variance: "160.00000000",
      }),
    ];
  }
  if (path === "payroll") {
    if (token === "empty") return [];
    return [
      pay({
        id: id(53),
        expected_on: addDays(9),
        period_start: addDays(-5),
        period_end: addDays(8),
      }),
      pay({ id: id(51), received_on: today }),
      pay({
        id: id(52),
        expected_on: addDays(-40),
        period_start: addDays(-55),
        period_end: addDays(-41),
      }),
    ];
  }
  if (path === "reports/financial") {
    if (token === "empty") {
      return report({
        income: "0",
        expenses: "0",
        categories: [],
        closing_net_worth: netWorth({ accounts: [] }),
      });
    }
    if (token === "incomplete") {
      return report({
        expenses: null,
        closing_net_worth: netWorth({
          net_worth: null,
          complete: false,
          accounts: [
            {
              ...netWorth().accounts[0],
              name: "Rupee savings",
              currency: "INR",
              valued_amount: null,
            },
          ],
        }),
      });
    }
    return report({ currency: url.searchParams.get("currency") });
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

async function page(path, token) {
  const { status, html } = await renderPage(app.base, path, token);
  assert.equal(status, 200, path);
  return html;
}

test("TC-FE-006 the budgets page shows the month's plan, spending and review", async () => {
  const html = await page("/budgets", "synthetic");
  assert.ok(queries.get("synthetic").includes(`budgets?month=${thisMonth}-01`));
  assert.match(html, /<h1[^>]*>Monthly budgets<\/h1>/);
  assert.match(
    html,
    new RegExp(`aria-current="date">${monthLabel(thisMonth)}<`),
  );
  assert.match(
    html,
    new RegExp(`href="/budgets\\?month=${shiftMonth(thisMonth, -1)}"`),
  );
  assert.match(
    html,
    /<dt[^>]*>Planned<\/dt><dd[^>]*><span class="tabular-nums">\$1,700\.00 USD<\/span><\/dd><dd[^>]*>Plus <span class="tabular-nums">\$100\.00 USD<\/span> carried over/,
  );
  assert.match(
    html,
    /<dt[^>]*>Spent<\/dt><dd[^>]*><span class="tabular-nums">\$1,865\.00 USD/,
  );
  assert.match(
    html,
    /<dt[^>]*>Remaining<\/dt><dd[^>]*><span class="tabular-nums">-\$65\.00 USD<\/span><\/dd><dd[^>]*>Over budget/,
  );
  assert.match(
    html,
    /<span>Housing<\/span><span[^>]*><span class="tabular-nums">\$1,300\.00 USD<\/span> of <span class="tabular-nums">\$1,000\.00 USD<\/span> · over by <span class="tabular-nums">\$300\.00 USD/,
  );
  assert.match(html, /aria-label="Groceries: 85% used"/);
  assert.match(
    html,
    /<h2[^>]*>Upcoming budget review<\/h2><ul[^>]*><li[^>]*><div><h3[^>]*>Housing<\/h3><p[^>]*>Over budget<\/p>/,
  );
  assert.match(
    html,
    /<h3[^>]*>Groceries<\/h3><p[^>]*>Close to the limit<\/p><\/div><strong[^>]*>85%<\/strong>/,
  );
  assert.doesNotMatch(html, /\$3,500|\$2,460|Utilities/);

  await page("/budgets?month=2026-11", "chosen");
  assert.ok(queries.get("chosen").includes("budgets?month=2026-11-01"));
  assert.match(await page("/budgets", "empty"), /No budgets for /);
  assert.match(
    await page("/budgets", "down"),
    /role="alert"[^>]*>.*?<h2[^>]*>Budgets are unavailable/,
  );
});

test("TC-FE-006 the income page shows received, expected and pending pay", async () => {
  const html = await page("/income", "synthetic");
  assert.ok(queries.get("synthetic").includes("payroll"));
  assert.match(
    html,
    /<dt[^>]*>Received<\/dt><dd[^>]*><span class="tabular-nums">\$2,450\.00 USD/,
  );
  assert.match(
    html,
    /<dt[^>]*>Pending<\/dt><dd[^>]*><span class="tabular-nums">\$4,900\.00 USD/,
  );
  assert.match(
    html,
    /<dt[^>]*>Expected<\/dt><dd[^>]*><span class="tabular-nums">\$2,450\.00 USD<\/span><\/dd><dd[^>]*>Next paycheck, /,
  );
  assert.match(
    html,
    /<p[^>]*>Received · [A-Z][a-z]{2} \d{1,2} · Gross <span class="tabular-nums">\$2,800\.00 USD<\/span>, deductions <span class="tabular-nums">\$350\.00 USD/,
  );
  assert.match(html, /<p[^>]*>Overdue, expected · /);
  assert.match(html, /<h2[^>]*>Payroll assumptions<\/h2>/);
  assert.doesNotMatch(html, /\$4,900\.00 USD<\/span><\/dd><dd[^>]*>November/);
  assert.match(await page("/income", "empty"), /No payroll yet/);
  assert.match(
    await page("/income", "down"),
    /role="alert"[^>]*>.*?<h2[^>]*>Income is unavailable/,
  );
});

test("TC-FE-007 the reports page summarizes the chosen month and currency", async () => {
  const html = await page("/reports?month=2026-11&currency=INR", "synthetic");
  const range = "start=2026-11-01&end=2026-12-01&currency=INR";
  assert.ok(queries.get("synthetic").includes(`reports/financial?${range}`));
  assert.match(
    html,
    /<dt[^>]*>Net cash flow<\/dt><dd[^>]*>\+<span class="tabular-nums">₹1,690\.00 INR/,
  );
  assert.match(html, /<dt[^>]*>Savings rate<\/dt><dd[^>]*>34\.5%<\/dd>/);
  assert.match(
    html,
    /<dt[^>]*>Net worth<\/dt><dd[^>]*><span class="tabular-nums">₹12,950\.00 INR/,
  );
  assert.match(
    html,
    /<span>Uncategorized<\/span><span[^>]*><span class="tabular-nums">₹1,610\.00 INR<\/span> · 50%/,
  );
  assert.match(
    html,
    /<span>Groceries<\/span><span[^>]*><span class="tabular-nums">₹400\.00 INR<\/span> · 12%/,
  );
  assert.doesNotMatch(html, /Salary/);
  assert.ok(
    html.includes(
      `href="/reports/export?${range.replaceAll("&", "&amp;")}" download=""`,
    ),
  );
  assert.match(
    html,
    /<a(?=[^>]*aria-current="true")(?=[^>]*href="\/reports\?month=2026-11&amp;currency=INR")[^>]*>INR<\/a>/,
  );
  assert.match(html, /href="\/reports\?month=2026-10&amp;currency=INR"/);
  assert.doesNotMatch(html, /\+\$1,690|34%<|Net worth history|Debt repayment/);

  const incomplete = await page("/reports?month=2026-11", "incomplete");
  assert.match(
    incomplete,
    /<dt[^>]*>Net cash flow<\/dt><dd[^>]*><span class="tabular-nums">Unavailable/,
  );
  assert.match(incomplete, /<dt[^>]*>Savings rate<\/dt><dd[^>]*>Unavailable/);
  assert.match(
    incomplete,
    /no exchange rate to USD[^<]*Net worth is incomplete\.[^<]*Rupee savings\./,
  );
  assert.match(await page("/reports", "empty"), /Nothing to report for /);
  assert.match(
    await page("/reports", "down"),
    /role="alert"[^>]*>.*?<h2[^>]*>Reports are unavailable/,
  );
});

test("PFA1-131 the CSV export lives under Reports, and old Financial workspace links redirect", async () => {
  const headers = { Cookie: `${sessionCookie}=exporting` };
  const query = "start=2026-11-01&end=2026-12-01&currency=INR";
  const csv = await fetch(`${app.base}/reports/export?${query}`, { headers });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-type"), /^text\/csv/);
  assert.match(
    csv.headers.get("content-disposition"),
    /attachment; filename="paisa360-report\.csv"/,
  );
  assert.equal(csv.headers.get("cache-control"), "private, no-store");
  assert.ok(
    queries.get("exporting").includes(`reports/financial?${query}&format=csv`),
  );

  for (const [from, to] of [
    ["/finance", "/overview"],
    [`/finance/export?${query}`, `/reports/export?${query}`],
  ]) {
    const moved = await fetch(`${app.base}${from}`, {
      headers,
      redirect: "manual",
    });
    assert.equal(moved.status, 308, from);
    const target = new URL(moved.headers.get("location"), app.base);
    assert.equal(`${target.pathname}${target.search}`, to);
  }
});
