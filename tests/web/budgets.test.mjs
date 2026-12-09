import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  parseBudget,
  resultFor,
} from "../../apps/web/src/app/(workspace)/budgets/budget-edit.ts";
import {
  actionResult as callBudgets,
  syntheticApi,
} from "./support/actions.mjs";
import { renderPage, startApp } from "./support/app-server.mjs";
import { id } from "./support/fixtures.mjs";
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

const api = syntheticApi({
  statuses: { rejected: 422, gone: 404, unavailable: 503 },
  saved: (_path, body) => JSON.parse(body),
  read(path, _url, token) {
    if (path === "categories") {
      if (token === "no-categories") return [];
      if (token === "categories-down") return null;
      return [
        { id: housing, name: "Housing", kind: "expense" },
        { id: groceries, name: "Groceries", kind: "expense" },
        { id: salary, name: "Salary", kind: "income" },
      ];
    }
    if (path === "budgets") {
      if (token === "empty" || token === "no-categories") return [];
      return [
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
      ];
    }
    return undefined;
  },
});
const { queries, writes } = api;

before(async () => {
  app = await startApp(api.handle);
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
  // A shadcn/ui dialog renders only when opened; the end-to-end tests check it.
  assert.doesNotMatch(html, /<dialog/);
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

const actionResult = (token, args) =>
  callBudgets(
    app.base,
    "/budgets?month=2026-11",
    "budgets/actions.ts",
    "setBudget",
    token,
    args,
  );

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
