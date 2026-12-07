import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  MAX_BYTES,
  canConfirm,
  failureMessage,
  fileProblem,
  importBody,
  toBase64,
} from "../../apps/web/src/app/(workspace)/imports/import-view.ts";
import { renderPage, sendJson, startApp } from "./support/app-server.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const csv =
  "date,amount,currency,kind,merchant\n2026-11-02,12.50,USD,expense,Cafe\n";

test("TC-IMP-001 files are checked before they are sent", () => {
  assert.equal(fileProblem("statement", "nov.CSV", 120), null);
  assert.equal(fileProblem("statement", "nov.pdf", 120), "Choose a CSV file.");
  assert.equal(fileProblem("schedule", "loan.pdf", 120), null);
  assert.equal(
    fileProblem("schedule", "loan.xlsx", 120),
    "Choose a CSV or PDF file.",
  );
  assert.equal(fileProblem("statement", "nov.csv", 0), "The file is empty.");
  assert.equal(
    fileProblem("statement", "nov.csv", MAX_BYTES + 1),
    "Choose a file of 256 KB or less.",
  );
  const bytes = new Uint8Array(70_000).map((_, index) => index % 256);
  assert.equal(toBase64(bytes), Buffer.from(bytes).toString("base64"));
});

test("TC-IMP-001 the server action accepts only well-formed import requests", () => {
  assert.deepEqual(
    importBody({
      kind: "statement",
      target: id(1),
      filename: "nov.csv",
      csvText: csv,
    }),
    {
      ok: true,
      kind: "statement",
      body: { account_id: id(1), filename: "nov.csv", csv_text: csv },
    },
  );
  assert.deepEqual(
    importBody({
      kind: "schedule",
      target: id(2),
      filename: "loan.pdf",
      pdfBase64: "JVBERi0=",
    }),
    {
      ok: true,
      kind: "schedule",
      body: { debt_id: id(2), filename: "loan.pdf", pdf_base64: "JVBERi0=" },
    },
  );
  for (const bad of [
    null,
    { kind: "payroll", target: id(1), filename: "a.csv", csvText: csv },
    {
      kind: "statement",
      target: "../accounts",
      filename: "a.csv",
      csvText: csv,
    },
    { kind: "statement", target: id(1), filename: "../a.csv", csvText: csv },
    {
      kind: "statement",
      target: id(1),
      filename: "a.pdf",
      pdfBase64: "JVBERi0=",
    },
    {
      kind: "statement",
      target: id(1),
      filename: "a.csv",
      csvText: "x".repeat(MAX_BYTES + 1),
    },
    {
      kind: "schedule",
      target: id(2),
      filename: "a.pdf",
      pdfBase64: "not base64!",
    },
    {
      kind: "schedule",
      target: id(2),
      filename: "a.csv",
      csvText: csv,
      pdfBase64: "AA==",
    },
  ]) {
    assert.deepEqual(
      importBody(bad),
      { ok: false },
      JSON.stringify(bad)?.slice(0, 80),
    );
  }
});

test("TC-IMP-002 rejections are explained and only clean previews can be saved", () => {
  assert.match(
    failureMessage(422, "statement"),
    /date,amount,currency,kind,merchant\./,
  );
  assert.match(failureMessage(422, "schedule"), /TOTAL row/);
  assert.match(failureMessage(413, "statement"), /too large/);
  assert.match(failureMessage(404, "schedule"), /isn't available/);
  assert.match(failureMessage(null, "statement"), /nothing was saved/);
  const ready = { fingerprint: "f", rows: [{}], errors: [], duplicate: false };
  assert.equal(canConfirm(ready, false), true);
  assert.equal(canConfirm({ ...ready, rows: [] }, false), false);
  assert.equal(
    canConfirm({ ...ready, errors: [{ line: 3, message: "x" }] }, false),
    false,
  );
  assert.equal(canConfirm({ ...ready, duplicate: true }, false), false);
  const pdf = { ...ready, fields_to_review: ["due_date"] };
  assert.equal(canConfirm(pdf, false), false);
  assert.equal(canConfirm(pdf, true), true);
});

// Rendering tests run the built app against a synthetic API.
const queries = new Map();
let app;

function account(accountId, name, currency, source = "manual") {
  return {
    id: accountId,
    name,
    currency,
    kind: "asset",
    source,
    institution: null,
    connection_id: null,
    connection_status: null,
    archived_on: null,
    balance: {
      amount: "0",
      source: "ledger",
      effective_at: null,
      observed_at: null,
      status: "fresh",
    },
  };
}

before(async () => {
  app = await startApp((url, token, request, response) => {
    const path = url.pathname.replace("/api/v1/", "");
    queries.set(token, [...(queries.get(token) ?? []), `${path}${url.search}`]);
    if (token === "down") {
      response.writeHead(503).end();
    } else if (path === "accounts") {
      sendJson(
        response,
        token === "empty"
          ? []
          : [
              account(id(1), "Everyday checking", "USD"),
              account(id(2), "Rupee savings", "INR"),
              account(id(3), "Plaid checking", "USD", "plaid"),
            ],
      );
    } else if (path === "debts") {
      sendJson(response, [
        { id: id(9), name: "Education loan", currency: "INR" },
      ]);
    } else {
      response.writeHead(404).end();
    }
  });
});

after(() => app?.stop());

test("TC-IMP-001 the documents page offers manual accounts as statement destinations", async () => {
  const { status, html } = await renderPage(app.base, "/imports", "synthetic");
  assert.equal(status, 200);
  assert.ok(
    queries.get("synthetic").some((query) => query.startsWith("accounts?")),
  );
  assert.ok(queries.get("synthetic").includes("debts"));
  assert.match(html, /<h1 class="font-semibold">Documents and imports<\/h1>/);
  assert.match(html, /<h2>Import financial records<\/h2>/);
  assert.match(html, /Bank statement/);
  assert.match(html, /Loan repayment schedule/);
  assert.match(
    html,
    new RegExp(`<option value="${id(1)}">Everyday checking \\(USD\\)</option>`),
  );
  assert.match(
    html,
    new RegExp(`<option value="${id(2)}">Rupee savings \\(INR\\)</option>`),
  );
  assert.doesNotMatch(html, /Plaid checking/);
  assert.match(html, /accept="\.csv"/);
  assert.match(html, /<code>date,amount,currency,kind,merchant<\/code>/);
  assert.match(html, /Nothing is saved until you confirm the preview\./);
  assert.doesNotMatch(
    html,
    /Import history|Checking statement\.csv|42 records|Duplicate detected/,
  );
});

test("TC-IMP-001 without a manual account, the page says how to start", async () => {
  const { html } = await renderPage(app.base, "/imports", "empty");
  assert.match(html, /Statements import into an active manual account\./);
  assert.match(html, /href="\/accounts#add-manual-account"/);
  assert.doesNotMatch(html, /id="import-file"/);
});

test("TC-IMP-002 an unavailable API is shown without signing the owner out", async () => {
  const { status, html } = await renderPage(app.base, "/imports", "down");
  assert.equal(status, 200);
  assert.match(html, /role="alert">Accounts are unavailable right now\./);
});
