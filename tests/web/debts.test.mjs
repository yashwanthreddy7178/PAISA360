import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import {
  forecastPrefill,
  linkableAccounts,
  parseDebt,
  parseDebtChanges,
  parseRateChange,
  percentToRate,
  rateToPercent,
  resultFor,
} from "../../apps/web/src/app/(workspace)/debts/debt-view.ts";
import { shiftDecimal, trimDecimal } from "../../apps/web/src/lib/decimal.ts";
import {
  renderPage,
  sendJson,
  sessionCookie,
  startApp,
} from "./support/app-server.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const today = "2026-12-07";

function account(n, name, overrides = {}) {
  return {
    id: id(n),
    name,
    currency: "INR",
    kind: "liability",
    source: "manual",
    institution: null,
    connection_id: null,
    connection_status: null,
    archived_on: null,
    ...overrides,
    balance: {
      amount: "250000.00000000",
      source: "ledger",
      effective_at: null,
      observed_at: null,
      status: "fresh",
      ...overrides.balance,
    },
  };
}

function debt(n, name, overrides = {}) {
  return {
    id: id(n),
    name,
    currency: "INR",
    original_principal: "500000.00000000",
    minimum_payment: "10624.50000000",
    term_months: 60,
    originated_on: "2025-11-02",
    account_id: null,
    closed_on: null,
    annual_rate: "0.09500000",
    rates: [{ effective_from: "2025-11-02", annual_rate: "0.09500000" }],
    ...overrides,
  };
}

test("PFA1-126 rates convert to and from percentages exactly", () => {
  assert.equal(shiftDecimal("0.095", 2), "9.5");
  assert.equal(shiftDecimal("9.5", -2), "0.095");
  assert.equal(shiftDecimal("12", -2), "0.12");
  assert.equal(shiftDecimal("1", 2), "100");
  assert.equal(shiftDecimal("0", 2), "0");
  assert.equal(shiftDecimal("999999.999999", -2), "9999.99999999");
  assert.equal(shiftDecimal("-0.5", 2), "-50");
  assert.equal(trimDecimal("500000.00000000"), "500000");
  assert.equal(trimDecimal("0010.50"), "10.5");
  assert.equal(trimDecimal("-0.000"), "0");
  // Long runs of zeros stay linear: no backtracking regular expression.
  const zeros = "0".repeat(100_000);
  assert.equal(trimDecimal(`1.${zeros}1`), `1.${zeros}1`);
  assert.equal(trimDecimal(`1.5${zeros}`), "1.5");
  assert.throws(() => shiftDecimal("1e3", 2));
  assert.equal(percentToRate("9.5"), "0.095");
  assert.equal(percentToRate("0.000001"), "0.00000001");
  assert.equal(rateToPercent("0.09500000"), "9.5");
  assert.equal(rateToPercent("0.00000000"), "0");
});

test("PFA1-126 new debts are validated as the API validates them", () => {
  const valid = {
    name: "  Education loan ",
    currency: "INR",
    originalPrincipal: "500000.00",
    minimumPayment: "0",
    termMonths: "60",
    originatedOn: "2025-11-02",
    annualRatePercent: "9.5",
    accountId: "",
  };
  assert.deepEqual(parseDebt(valid, today), {
    ok: true,
    input: {
      name: "Education loan",
      currency: "INR",
      originalPrincipal: "500000.00",
      minimumPayment: "0",
      termMonths: 60,
      originatedOn: "2025-11-02",
      annualRatePercent: "9.5",
      accountId: null,
    },
  });
  const accounts = [{ id: id(1), currency: "USD" }];
  for (const [change, field] of [
    [{ name: " " }, "name"],
    [{ name: "x".repeat(121) }, "name"],
    [{ currency: "EUR" }, "currency"],
    [{ originalPrincipal: "0" }, "originalPrincipal"],
    [{ originalPrincipal: "0.00" }, "originalPrincipal"],
    [{ originalPrincipal: "-5" }, "originalPrincipal"],
    [{ originalPrincipal: "1.123456789" }, "originalPrincipal"],
    [{ minimumPayment: "-1" }, "minimumPayment"],
    [{ minimumPayment: "" }, "minimumPayment"],
    [{ termMonths: "0" }, "termMonths"],
    [{ termMonths: "601" }, "termMonths"],
    [{ termMonths: "12.5" }, "termMonths"],
    [{ termMonths: { months: 12 } }, "termMonths"],
    [{ originatedOn: "2026-12-08" }, "originatedOn"],
    [{ originatedOn: "2026-02-30" }, "originatedOn"],
    [{ annualRatePercent: "-1" }, "annualRatePercent"],
    [{ annualRatePercent: "9.1234567" }, "annualRatePercent"],
    [{ annualRatePercent: "1000000" }, "annualRatePercent"],
    [{ accountId: "../accounts" }, "accountId"],
    [{ accountId: id(1) }, "accountId"],
  ]) {
    const result = parseDebt({ ...valid, ...change }, today, accounts);
    assert.equal(result.ok, false, JSON.stringify(change));
    assert.ok(result.errors[field], JSON.stringify(change));
  }
  assert.equal(parseDebt({ ...valid, termMonths: 600 }, today).ok, true);
  assert.equal(parseDebt(null, today).ok, false);
});

test("PFA1-126 edits and rate changes are validated", () => {
  assert.deepEqual(
    parseDebtChanges({ name: " Study loan ", minimumPayment: "11000" }),
    { ok: true, changes: { name: "Study loan", minimumPayment: "11000" } },
  );
  assert.deepEqual(
    Object.keys(parseDebtChanges({ name: "", minimumPayment: "-1" }).errors),
    ["name", "minimumPayment"],
  );
  assert.deepEqual(
    parseRateChange(
      { effectiveFrom: "2026-11-01", annualRatePercent: "8.75" },
      "2025-11-02",
    ),
    {
      ok: true,
      input: { effectiveFrom: "2026-11-01", annualRatePercent: "8.75" },
    },
  );
  assert.match(
    parseRateChange(
      { effectiveFrom: "2025-11-01", annualRatePercent: "8" },
      "2025-11-02",
    ).errors.effectiveFrom,
    /can't start before the debt did/,
  );
  assert.deepEqual(resultFor(201), { ok: true });
  assert.deepEqual(resultFor(422), { ok: false, reason: "invalid" });
  assert.deepEqual(resultFor(404), { ok: false, reason: "missing" });
  assert.deepEqual(resultFor(401), { ok: false, reason: "session" });
  assert.deepEqual(resultFor(null), { ok: false, reason: "unavailable" });
});

test("PFA1-126 a stored debt fills in what the forecast needs", () => {
  const loan = debt(1, "Education loan", {
    rates: [
      { effective_from: "2025-11-02", annual_rate: "0.09500000" },
      { effective_from: "2026-11-01", annual_rate: "0.08750000" },
    ],
  });
  assert.deepEqual(forecastPrefill(loan, account(5, "Loan account"), today), {
    id: id(1),
    name: "Education loan",
    currency: "INR",
    originalPrincipal: "500000",
    minimumPayment: "10624.5",
    rates: "2025-11-02 0.095\n2026-11-01 0.0875",
    lenderBalance: "250000",
    balanceDate: today,
  });
  const linked = account(6, "Plaid loan", {
    source: "plaid",
    balance: { amount: "1200.50", effective_at: "2026-12-05T09:00:00Z" },
  });
  const fromPlaid = forecastPrefill(loan, linked, today);
  assert.equal(fromPlaid.lenderBalance, "1200.5");
  assert.equal(fromPlaid.balanceDate, "2026-12-05");
  for (const missing of [
    undefined,
    account(7, "Missing", { balance: { amount: null, status: "missing" } }),
    account(8, "Overpaid", { balance: { amount: "-10.00000000" } }),
  ]) {
    const prefill = forecastPrefill(loan, missing, today);
    assert.equal(prefill.lenderBalance, "");
    assert.equal(prefill.balanceDate, "");
  }
  assert.deepEqual(
    linkableAccounts([
      account(1, "Loan"),
      account(2, "Savings", { kind: "asset" }),
      account(3, "Old loan", { archived_on: "2026-01-01" }),
      account(4, "Unknown", { kind: null }),
    ]).map(({ name }) => name),
    ["Loan"],
  );
});

// The rendering tests run the built app against a synthetic API. The session token
// chooses the scenario.
const requests = new Map();
let app;

function debtsFor(token) {
  if (token === "empty") return [];
  return [
    debt(1, "Synthetic education loan", { account_id: id(5) }),
    debt(2, "Synthetic car loan", {
      currency: "USD",
      original_principal: "18000.00000000",
      minimum_payment: "350.00000000",
      annual_rate: null,
      rates: [],
    }),
    debt(3, "Synthetic paid-off card", { closed_on: "2026-10-01" }),
  ];
}

before(async () => {
  app = await startApp((url, token, request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const path = url.pathname.replace("/api/v1/", "");
      requests.set(token, [
        ...(requests.get(token) ?? []),
        `${request.method} ${path}${url.search}${body ? ` ${body}` : ""}`,
      ]);
      if (path === "debts" && request.method === "GET") {
        if (token === "down") return response.writeHead(503).end();
        return sendJson(response, debtsFor(token));
      }
      if (path === "accounts") {
        if (token === "accounts-down") return response.writeHead(503).end();
        return sendJson(response, [
          account(5, "Synthetic loan account"),
          account(9, "Synthetic old card", { archived_on: "2026-06-01" }),
        ]);
      }
      if (request.method !== "GET" && path.startsWith("debts")) {
        if (token === "rejected") return response.writeHead(422).end();
        return sendJson(response, debt(1, "Saved"), 201);
      }
      response.writeHead(404).end();
    });
  });
});

after(() => app?.stop());

async function debtsPage(token) {
  const { status, html } = await renderPage(app.base, "/debts", token);
  assert.equal(status, 200);
  return html;
}

test("PFA1-126 the page lists stored debts and offers them to the forecast", async () => {
  const html = await debtsPage("synthetic");
  assert.deepEqual(requests.get("synthetic").sort(), [
    "GET accounts?limit=100&include_archived=true",
    "GET debts?include_closed=true",
  ]);
  assert.match(html, /<h1 class="font-semibold">Debt repayment<\/h1>/);
  assert.match(html, /<h2 id="stored-debts-heading">Stored debts<\/h2>/);
  assert.match(html, /<h3>Synthetic education loan<\/h3>/);
  assert.ok(html.includes("Linked to Synthetic loan account"));
  assert.ok(html.includes("₹5,00,000.00"));
  assert.ok(html.includes("₹10,624.50"));
  assert.ok(html.includes("9.5%"));
  assert.ok(html.includes("$18,000.00"));
  assert.match(html, /<dt>Annual rate<\/dt><dd>Unavailable<\/dd>/);
  assert.match(html, /aria-label="Actions for Synthetic car loan"/);
  assert.match(html, /<summary>Closed debts \(1\)<\/summary>/);
  assert.match(html, /aria-label="Reopen Synthetic paid-off card"/);
  assert.doesNotMatch(html, /aria-label="Actions for Synthetic paid-off card"/);
  assert.match(html, /<button[^>]*id="add-debt"[^>]*>Add a debt<\/button>/);
  // Open debts prefill the forecast; the closed one doesn't.
  assert.ok(html.includes("Fill in from a stored debt"));
  assert.match(
    html,
    new RegExp(
      `<option value="${id(1)}">Synthetic education loan \\(INR\\)</option>`,
    ),
  );
  assert.doesNotMatch(html, new RegExp(`<option value="${id(3)}">`));
  // The forecast and the Plaid fallback still render.
  for (const marker of [
    "Repayment strategy",
    "Projected balance unavailable",
    "APR history",
    "Compare forecasts",
    "Your debts",
    "Plaid liability details are unavailable.",
  ]) {
    assert.ok(html.includes(marker), marker);
  }
  assert.match(
    html,
    /href="\/accounts#add-manual-account"[^>]*>Add a manual account<\/a>/,
  );
  // The document metadata that pwa.test.mjs checks on static pages.
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>Debts \| Paisa360<\/title>/);
  assert.match(html, /<link rel="manifest" href="\/manifest.webmanifest"/);
  assert.match(html, /<meta name="theme-color" content="#126b57"/);
  assert.match(html, /href="#workspace-content"[^>]*>Skip to content<\/a>/);
  assert.match(html, /aria-current="page"[^>]*>Debts<\/a>/);
});

test("PFA1-126 an owner without debts sees how to start", async () => {
  const html = await debtsPage("empty");
  assert.match(html, /No debts yet/);
  assert.match(html, /Add a debt/);
  assert.doesNotMatch(html, /Fill in from a stored debt|Closed debts/);
});

test("PFA1-126 an API failure is shown without signing the owner out", async () => {
  const html = await debtsPage("down");
  assert.match(html, /role="alert"><h2>Debts are unavailable<\/h2>/);
  assert.doesNotMatch(html, /id="add-debt"/);
  assert.ok(html.includes("Repayment strategy"));
  const withoutAccounts = await debtsPage("accounts-down");
  assert.match(withoutAccounts, /<h3>Synthetic education loan<\/h3>/);
  assert.doesNotMatch(withoutAccounts, /Linked to/);
});

// Server actions run in the built app, so these check what reaches the API.
async function callAction(name, token, args) {
  const manifest = JSON.parse(
    await readFile(
      new URL(
        "../../apps/web/.next/server/server-reference-manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const [actionId] = Object.entries(manifest.node).find(
    ([, entry]) =>
      entry.exportedName === name &&
      entry.filename.replaceAll("\\", "/").endsWith("debts/actions.ts"),
  );
  const response = await fetch(`${app.base}/debts`, {
    method: "POST",
    headers: {
      "Next-Action": actionId,
      "Content-Type": "text/plain;charset=UTF-8",
      Accept: "text/x-component",
      Origin: app.base,
      Cookie: `${sessionCookie}=${token}`,
    },
    body: JSON.stringify(args),
  });
  assert.equal(response.status, 200);
  const result = (await response.text()).match(
    /\{"ok":(?:true|false)[^\n]*?\}(?=\n|$)/,
  )?.[0];
  assert.ok(result, `${name} returned a result`);
  return JSON.parse(result);
}

const writes = (token) =>
  (requests.get(token) ?? []).filter((line) => !line.startsWith("GET "));

test("PFA1-126 adding a debt sends the rate as a fraction", async () => {
  const input = {
    name: " Synthetic education loan ",
    currency: "INR",
    originalPrincipal: "500000.00",
    minimumPayment: "10624.50",
    termMonths: "60",
    originatedOn: "2025-11-02",
    annualRatePercent: "9.5",
    accountId: id(5),
  };
  assert.deepEqual(await callAction("createDebt", "create", [input]), {
    ok: true,
  });
  assert.deepEqual(writes("create"), [
    `POST debts ${JSON.stringify({
      name: "Synthetic education loan",
      currency: "INR",
      original_principal: "500000.00",
      minimum_payment: "10624.50",
      term_months: 60,
      originated_on: "2025-11-02",
      annual_rate: "0.095",
      account_id: id(5),
    })}`,
  ]);
  const invalid = await callAction("createDebt", "invalid", [
    { ...input, annualRatePercent: "nine" },
  ]);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, "invalid");
  assert.ok(invalid.errors.annualRatePercent);
  assert.deepEqual(writes("invalid"), []);
  assert.deepEqual(await callAction("createDebt", "rejected", [input]), {
    ok: false,
    reason: "invalid",
  });
});

test("PFA1-126 edits, rate changes and closing reach the API", async () => {
  assert.deepEqual(
    await callAction("updateDebt", "edit", [
      id(1),
      { name: "Study loan", minimumPayment: "11000" },
    ]),
    { ok: true },
  );
  assert.deepEqual(
    await callAction("recordDebtRate", "edit", [
      id(1),
      "2025-11-02",
      { effectiveFrom: "2026-11-01", annualRatePercent: "8.75" },
    ]),
    { ok: true },
  );
  assert.deepEqual(await callAction("setDebtClosed", "edit", [id(1), true]), {
    ok: true,
  });
  assert.deepEqual(writes("edit"), [
    `PATCH debts/${id(1)} {"name":"Study loan","minimum_payment":"11000"}`,
    `PUT debts/${id(1)}/rates {"effective_from":"2026-11-01","annual_rate":"0.0875"}`,
    `PATCH debts/${id(1)} {"closed":true}`,
  ]);
  for (const [name, args] of [
    ["updateDebt", ["../accounts", { name: "x", minimumPayment: "1" }]],
    ["setDebtClosed", [id(1), "yes"]],
    ["recordDebtRate", [id(1), "2025-11-02", { effectiveFrom: "2025-01-01" }]],
  ]) {
    assert.equal((await callAction(name, "refused", args)).ok, false, name);
  }
  assert.deepEqual(writes("refused"), []);
});
