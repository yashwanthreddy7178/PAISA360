import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import {
  parseBudget,
  resultFor,
} from "../../apps/web/src/app/(workspace)/budgets/budget-edit.ts";
import {
  renderPage,
  sendJson,
  sessionCookie,
  startApp,
} from "./support/app-server.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const housing = id(1);
const groceries = id(2);
const salary = id(3);

const valid = {
  categoryId: housing,
  month: "2026-11",
  currency: "USD",
  planned: " 1200.50 ",
  rollover: "on",
};

test("PFA1-129 budget targets are validated as the API validates them", () => {
  assert.deepEqual(parseBudget(valid, [housing, groceries]), {
    ok: true,
    value: {
      categoryId: housing,
      month: "2026-11",
      currency: "USD",
      planned: "1200.50",
      rollover: true,
    },
  });
  assert.equal(parseBudget({ ...valid, planned: "0" }).ok, true);
  assert.equal(
    parseBudget({ ...valid, rollover: undefined }).value.rollover,
    false,
  );
  for (const [change, field] of [
    [{ categoryId: salary }, "categoryId"],
    [{ categoryId: "../budgets" }, "categoryId"],
    [{ month: "2026-13" }, "month"],
    [{ month: "2026-11-01" }, "month"],
    [{ month: "9999-12" }, "month"],
    [{ currency: "EUR" }, "currency"],
    [{ planned: "-1" }, "planned"],
    [{ planned: "1.123456789" }, "planned"],
    [{ planned: "" }, "planned"],
  ]) {
    const result = parseBudget({ ...valid, ...change }, [housing, groceries]);
    assert.equal(result.ok, false, JSON.stringify(change));
    assert.ok(result.errors[field], JSON.stringify(change));
  }
  assert.deepEqual(resultFor(200), { ok: true });
  assert.deepEqual(resultFor(404), { ok: false, reason: "missing" });
});

// The rendering tests run the built app against a synthetic API. The session token
// chooses the scenario, and the API records the writes it receives.
const writes = new Map();
const queries = new Map();
let app;

function budget(overrides) {
  return {
    category_id: housing,
    category: "Housing",
    currency: "USD",
    month: "2026-11-01",
    planned: "1000.00000000",
    actual: "400.00000000",
    carried: "0.00000000",
    variance: "600.00000000",
    rollover: false,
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
        const status = { rejected: 422, gone: 404, unavailable: 503 }[token];
        if (status) return response.writeHead(status).end();
        return sendJson(response, JSON.parse(sent));
      }
      queries.set(token, [
        ...(queries.get(token) ?? []),
        `${path}${url.search}`,
      ]);
      if (path === "categories") {
        if (token === "no-categories") return sendJson(response, []);
        if (token === "categories-down") return response.writeHead(503).end();
        return sendJson(response, [
          { id: housing, name: "Housing", kind: "expense" },
          { id: groceries, name: "Groceries", kind: "expense" },
          { id: salary, name: "Salary", kind: "income" },
        ]);
      }
      if (path === "budgets") {
        if (token === "empty" || token === "no-categories") {
          return sendJson(response, []);
        }
        return sendJson(response, [
          budget({}),
          budget({
            category_id: groceries,
            category: "Groceries",
            currency: "INR",
            planned: "8000.00000000",
            actual: "7000.00000000",
            variance: "1000.00000000",
            rollover: true,
          }),
        ]);
      }
      response.writeHead(404).end();
    });
  });
});

after(() => app?.stop());

async function budgetsPage(token, search = "?month=2026-11") {
  const { status, html } = await renderPage(
    app.base,
    `/budgets${search}`,
    token,
  );
  assert.equal(status, 200);
  return html;
}

test("PFA1-129 the budgets page sets and changes targets in place", async () => {
  const html = await budgetsPage("synthetic");
  assert.deepEqual(queries.get("synthetic").sort(), [
    "budgets?month=2026-11-01",
    "categories",
  ]);
  assert.doesNotMatch(html, /\/finance#budgets/);
  assert.match(html, /<button[^>]*id="new-budget"[^>]*>New budget<\/button>/);
  assert.match(html, /<dialog[^>]*aria-labelledby="budget-dialog-title"/);
  assert.match(html, /aria-label="Edit the Housing budget in USD"[^>]*>Edit</);
  assert.match(
    html,
    /aria-label="Edit the Groceries budget in INR"[^>]*>Edit</,
  );
  // The form offers spending categories only.
  assert.ok(html.includes("Groceries"));
  assert.doesNotMatch(html, /Salary/);
});

test("PFA1-129 an owner without budgets or categories sees how to start", async () => {
  const empty = await budgetsPage("empty");
  assert.match(empty, /No budgets for November 2026/);
  assert.match(empty, />Set a budget<\/button>/);
  const none = await budgetsPage("no-categories");
  assert.match(none, />Set a budget<\/button>/);
  // The categories reach the form as props: none here, so it explains what to do.
  assert.doesNotMatch(none, /Housing/);
});

async function actionResult(token, args) {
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
      entry.exportedName === "setBudget" &&
      entry.filename.replaceAll("\\", "/").endsWith("budgets/actions.ts"),
  );
  const response = await fetch(`${app.base}/budgets?month=2026-11`, {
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
  assert.ok(found, "setBudget returned a result");
  return JSON.parse(found);
}

test("PFA1-129 saving a budget sends the API the month's first day", async () => {
  assert.deepEqual(await actionResult("write", [valid]), { ok: true });
  assert.deepEqual(writes.get("write"), [
    `PUT budgets {"category_id":"${housing}","month":"2026-11-01","currency":"USD","planned":"1200.50","rollover":true}`,
  ]);
  // The page re-renders with the same month after the save.
  assert.ok(queries.get("write").includes("budgets?month=2026-11-01"));
});

test("PFA1-129 rejected or invalid budgets save nothing and say why", async () => {
  const invalid = await actionResult("refused", [{ ...valid, planned: "-5" }]);
  assert.equal(invalid.reason, "invalid");
  assert.ok(invalid.errors.planned);
  assert.equal(writes.get("refused"), undefined);
  assert.deepEqual(await actionResult("rejected", [valid]), {
    ok: false,
    reason: "invalid",
    errors: { categoryId: "Budgets are set for spending categories only." },
  });
  assert.deepEqual(await actionResult("gone", [valid]), {
    ok: false,
    reason: "missing",
  });
  assert.deepEqual(await actionResult("unavailable", [valid]), {
    ok: false,
    reason: "unavailable",
  });
});
