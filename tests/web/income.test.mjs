import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import {
  netFromGross,
  parsePayroll,
  parseReceipt,
  resultFor,
} from "../../apps/web/src/app/(workspace)/income/income-edit.ts";
import {
  renderPage,
  sendJson,
  sessionCookie,
  startApp,
} from "./support/app-server.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const today = new Date().toISOString().slice(0, 10);

const valid = {
  accountId: id(1),
  periodStart: "2026-11-01",
  periodEnd: "2026-11-15",
  expectedOn: "2026-11-20",
  gross: "2800.00",
  deductions: [
    { name: " Federal tax ", amount: "300" },
    { name: "", amount: "" },
    { name: "Retirement", amount: "50.00" },
  ],
  net: "2450",
};

test("PFA1-128 expected pay is validated, and net pay is gross less deductions", () => {
  assert.deepEqual(parsePayroll(valid, [id(1)]), {
    ok: true,
    value: {
      ...valid,
      deductions: [
        { name: "Federal tax", amount: "300" },
        { name: "Retirement", amount: "50.00" },
      ],
    },
  });
  assert.equal(netFromGross("2800.00", valid.deductions), "2450.00");
  assert.equal(netFromGross("2800", []), "2800");
  assert.equal(netFromGross("abc", []), null);
  assert.match(
    parsePayroll({ ...valid, net: "2400" }).errors.net,
    /gross pay less deductions: 2450\.00/,
  );
  for (const [change, field] of [
    [{ accountId: id(9) }, "accountId"],
    [{ accountId: "../payroll" }, "accountId"],
    [{ periodStart: "2026-02-30" }, "periodStart"],
    [{ periodEnd: "2026-10-31" }, "periodEnd"],
    [{ expectedOn: "" }, "expectedOn"],
    [{ gross: "0" }, "gross"],
    [{ gross: "-2800" }, "gross"],
    [{ net: "0" }, "net"],
    [{ deductions: [{ name: "Tax", amount: "-5" }] }, "deduction-amount-0"],
    // Errors keep the line's place in the form, blank lines included.
    [
      {
        deductions: [
          { name: "", amount: "" },
          { name: "", amount: "5" },
        ],
      },
      "deduction-name-1",
    ],
    [
      { deductions: [{ name: "x".repeat(201), amount: "1" }] },
      "deduction-name-0",
    ],
    [
      {
        deductions: Array.from({ length: 51 }, () => ({
          name: "Tax",
          amount: "1",
        })),
      },
      "deductions",
    ],
  ]) {
    const result = parsePayroll({ ...valid, ...change }, [id(1)]);
    assert.equal(result.ok, false, JSON.stringify(change).slice(0, 80));
    assert.ok(result.errors[field], JSON.stringify(change).slice(0, 80));
  }
  assert.deepEqual(parseReceipt({ receivedOn: "2026-11-20" }, "2026-12-07"), {
    ok: true,
    value: { receivedOn: "2026-11-20" },
  });
  assert.match(
    parseReceipt({ receivedOn: "2026-12-08" }, "2026-12-07").errors.receivedOn,
    /once it has arrived/,
  );
  assert.deepEqual(resultFor(201), { ok: true });
  assert.deepEqual(resultFor(null), { ok: false, reason: "unavailable" });
});

// The rendering tests run the built app against a synthetic API. The session token
// chooses the scenario, and the API records the writes it receives.
const writes = new Map();
const writeStatus = { conflict: 409, rejected: 422, unavailable: 503 };
let app;

function account(n, name, overrides = {}) {
  return {
    id: id(n),
    name,
    currency: "USD",
    kind: "asset",
    source: "manual",
    institution: null,
    connection_id: null,
    connection_status: null,
    archived_on: null,
    balance: {
      amount: "100.00000000",
      source: "ledger",
      effective_at: null,
      observed_at: null,
      status: "fresh",
    },
    ...overrides,
  };
}

function pay(n, overrides = {}) {
  return {
    id: id(n),
    account_id: id(1),
    period_start: "2026-11-01",
    period_end: "2026-11-15",
    expected_on: today,
    received_on: null,
    gross: "2800.00000000",
    deductions: [{ name: "Federal tax", amount: "350.00000000" }],
    net: "2450.00000000",
    currency: "USD",
    ...overrides,
  };
}

before(async () => {
  app = await startApp((url, token, request, response) => {
    let sent = "";
    request.on("data", (chunk) => (sent += chunk));
    request.on("end", () => {
      const path = url.pathname.replace("/api/v1/", "");
      if (request.method !== "GET") {
        writes.set(token, [
          ...(writes.get(token) ?? []),
          `${request.method} ${path} ${sent}`,
        ]);
        const status = writeStatus[token];
        if (status) return response.writeHead(status).end();
        return sendJson(
          response,
          pay(60),
          request.method === "POST" ? 201 : 200,
        );
      }
      if (path === "accounts") {
        if (token === "no-accounts") return sendJson(response, []);
        return sendJson(response, [
          account(1, "Everyday checking"),
          account(2, "Credit card", { kind: "liability" }),
          account(3, "Old savings", { archived_on: "2026-01-01" }),
          account(4, "Linked checking", { source: "plaid" }),
          account(5, "Rupee savings", { currency: "INR" }),
        ]);
      }
      if (path === "payroll") {
        if (token === "down") return response.writeHead(503).end();
        if (token === "empty" || token === "no-accounts") {
          return sendJson(response, []);
        }
        return sendJson(response, [
          pay(51, { received_on: today }),
          pay(52, { period_start: "2026-11-16", period_end: "2026-11-30" }),
        ]);
      }
      response.writeHead(404).end();
    });
  });
});

after(() => app?.stop());

async function incomePage(token) {
  const { status, html } = await renderPage(app.base, "/income", token);
  assert.equal(status, 200);
  return html;
}

test("PFA1-128 the income page adds pay and records receipts in place", async () => {
  const html = await incomePage("synthetic");
  assert.doesNotMatch(html, /\/finance#payroll/);
  assert.match(
    html,
    /<button[^>]*id="add-pay"[^>]*>Add expected pay<\/button>/,
  );
  assert.match(html, /<dialog[^>]*aria-labelledby="income-dialog-title"/);
  // Only pay not yet received can be recorded.
  const receipts = [
    ...html.matchAll(/aria-label="Record receipt for ([^"]+)"/g),
  ];
  assert.deepEqual(
    receipts.map(([, label]) => label),
    ["the pay period Nov 16 to Nov 30"],
  );
  // The deposit accounts reach the form: active manual assets only.
  for (const name of ["Everyday checking", "Rupee savings"]) {
    assert.ok(html.includes(name), name);
  }
  for (const name of ["Credit card", "Old savings", "Linked checking"]) {
    assert.ok(!html.includes(name), name);
  }
});

test("PFA1-128 a new owner can start from the empty state", async () => {
  const html = await incomePage("empty");
  assert.match(html, /No payroll yet/);
  assert.equal(html.match(/>Add expected pay<\/button>/g)?.length, 2);
  assert.match(
    await incomePage("down"),
    /role="alert"><h2>Income is unavailable/,
  );
});

async function actionResult(name, token, args) {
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
      entry.filename.replaceAll("\\", "/").endsWith("income/actions.ts"),
  );
  const response = await fetch(`${app.base}/income`, {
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
  const found = (await response.text()).match(
    /\{"ok":(?:true|false)[^\n]*?\}(?=\n|$)/,
  )?.[0];
  assert.ok(found, `${name} returned a result`);
  return JSON.parse(found);
}

test("PFA1-128 recording pay and its receipt sends the API what it expects", async () => {
  assert.deepEqual(await actionResult("recordPayroll", "write", [valid]), {
    ok: true,
  });
  assert.deepEqual(
    await actionResult("recordReceipt", "write", [
      id(52),
      { receivedOn: today },
    ]),
    { ok: true },
  );
  assert.deepEqual(writes.get("write"), [
    `POST payroll ${JSON.stringify({
      account_id: id(1),
      period_start: "2026-11-01",
      period_end: "2026-11-15",
      expected_on: "2026-11-20",
      gross: "2800.00",
      deductions: [
        { name: "Federal tax", amount: "300" },
        { name: "Retirement", amount: "50.00" },
      ],
      net: "2450",
    })}`,
    `PUT payroll/${id(52)}/receipt {"received_on":"${today}"}`,
  ]);
});

test("PFA1-128 rejected or invalid pay saves nothing and says why", async () => {
  const wrong = await actionResult("recordPayroll", "refused", [
    { ...valid, net: "2500" },
  ]);
  assert.equal(wrong.reason, "invalid");
  assert.ok(wrong.errors.net);
  assert.equal(
    (await actionResult("recordReceipt", "refused", ["../x", {}])).reason,
    "missing",
  );
  assert.equal(writes.get("refused"), undefined);

  const receipt = [id(52), { receivedOn: today }];
  assert.match(
    (await actionResult("recordReceipt", "conflict", receipt)).errors
      .receivedOn,
    /already recorded as received/,
  );
  assert.match(
    (await actionResult("recordReceipt", "rejected", receipt)).errors
      .receivedOn,
    /on or after the account was opened/,
  );
  assert.deepEqual(await actionResult("recordPayroll", "rejected", [valid]), {
    ok: false,
    reason: "invalid",
  });
  assert.deepEqual(
    await actionResult("recordPayroll", "unavailable", [valid]),
    { ok: false, reason: "unavailable" },
  );
});
