import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import {
  parseAcceptance,
  resultFor,
} from "../../apps/web/src/app/(workspace)/bills/suggestion-edit.ts";
import {
  renderPage,
  sendJson,
  sessionCookie,
  startApp,
} from "./support/app-server.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const acceptance = {
  accountId: id(1),
  merchant: "Synthetic Gym",
  bill: {
    name: " Gym membership ",
    amount: "49.99",
    currency: "USD",
    firstDueOn: "2026-12-20",
    recurrence: "monthly",
    timeZone: "America/Phoenix",
    reminderDays: "3",
    remindersEnabled: true,
  },
};

test("PFA1-130 a bill for a suggestion is validated as the API validates it", () => {
  assert.deepEqual(parseAcceptance(acceptance, "USD"), {
    ok: true,
    value: {
      accountId: id(1),
      merchant: "Synthetic Gym",
      bill: {
        ...acceptance.bill,
        name: "Gym membership",
        reminderDays: 3,
      },
    },
  });
  for (const zone of [
    "UTC",
    "Asia/Kolkata",
    "America/Argentina/Buenos_Aires",
  ]) {
    assert.equal(
      parseAcceptance(
        { ...acceptance, bill: { ...acceptance.bill, timeZone: zone } },
        "USD",
      ).ok,
      true,
      zone,
    );
  }
  for (const [change, field] of [
    [{ name: " " }, "name"],
    [{ amount: "0" }, "amount"],
    [{ amount: "-5" }, "amount"],
    [{ currency: "INR" }, "currency"],
    [{ firstDueOn: "2026-02-30" }, "firstDueOn"],
    [{ recurrence: "biweekly" }, "recurrence"],
    [{ timeZone: "" }, "timeZone"],
    [{ timeZone: "../etc" }, "timeZone"],
    [{ reminderDays: "31" }, "reminderDays"],
    [{ reminderDays: "-1" }, "reminderDays"],
  ]) {
    const result = parseAcceptance(
      { ...acceptance, bill: { ...acceptance.bill, ...change } },
      "USD",
    );
    assert.equal(result.ok, false, JSON.stringify(change));
    assert.ok(result.errors[field], JSON.stringify(change));
  }
  assert.equal(
    parseAcceptance({ ...acceptance, accountId: "../x" }, "USD").ok,
    false,
  );
  assert.deepEqual(resultFor(201), { ok: true });
  assert.deepEqual(resultFor(404), { ok: false, reason: "missing" });
});

// The rendering tests run the built app against a synthetic API. The session token
// chooses the scenario, and the API records the writes it receives.
const writes = new Map();
let app;

const suggestion = {
  account_id: id(1),
  merchant: "Synthetic Gym",
  currency: "USD",
  amount: "49.99000000",
  next_on: "2026-12-20",
};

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
        const status = { conflict: 409, rejected: 422, gone: 404, down: 503 }[
          token
        ];
        if (status) return response.writeHead(status).end();
        return sendJson(response, {}, request.method === "POST" ? 201 : 200);
      }
      if (path === "bills") {
        return sendJson(response, {
          schedules: [],
          occurrences: [],
          upcoming_by_currency: {},
          overdue_by_currency: {},
        });
      }
      if (path === "recurring-expenses/suggestions") {
        if (token === "down") return response.writeHead(503).end();
        if (token === "none") return sendJson(response, []);
        return sendJson(response, [suggestion]);
      }
      if (path === "accounts") {
        return sendJson(response, [
          {
            id: id(1),
            name: "Everyday checking",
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
          },
        ]);
      }
      response.writeHead(404).end();
    });
  });
});

after(() => app?.stop());

async function billsPage(token) {
  const { status, html } = await renderPage(app.base, "/bills", token);
  assert.equal(status, 200);
  return html;
}

test("PFA1-130 the bills page lists suggestions to track or dismiss", async () => {
  const html = await billsPage("synthetic");
  assert.doesNotMatch(html, /\/finance#bills|Review recurring expense/);
  assert.match(
    html,
    /<h2 id="suggestions-heading">Suggestions to review<\/h2>/,
  );
  assert.match(
    html,
    /<strong>Synthetic Gym<\/strong> · <span class="ui-money">\$49\.99 USD<\/span> · next\s*around 2026-12-20 · Everyday checking/,
  );
  assert.match(
    html,
    /aria-label="Track Synthetic Gym as a bill"[^>]*>Track as a bill</,
  );
  assert.match(html, /aria-label="Dismiss Synthetic Gym"[^>]*>Dismiss</);
  assert.match(html, /<dialog[^>]*aria-labelledby="suggestion-dialog-title"/);
  assert.match(await billsPage("none"), /No new suggestions\./);
  const down = await billsPage("down");
  assert.match(down, /Suggestions are unavailable right now\./);
  // The rest of the page still works without suggestions.
  assert.match(down, /<h2>Add a bill<\/h2>/);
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
      entry.filename.replaceAll("\\", "/").endsWith("bills/actions.ts"),
  );
  const response = await fetch(`${app.base}/bills`, {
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

test("PFA1-130 tracking and dismissing send the API what it expects", async () => {
  assert.deepEqual(
    await actionResult("acceptSuggestion", "write", [acceptance, "USD"]),
    { ok: true },
  );
  assert.deepEqual(
    await actionResult("dismissSuggestion", "write", [
      id(1),
      " Synthetic Gym ",
    ]),
    { ok: true },
  );
  assert.deepEqual(writes.get("write"), [
    `POST recurring-expenses/accept ${JSON.stringify({
      account_id: id(1),
      merchant: "Synthetic Gym",
      bill: {
        name: "Gym membership",
        amount: "49.99",
        currency: "USD",
        first_due_on: "2026-12-20",
        recurrence: "monthly",
        time_zone: "America/Phoenix",
        reminder_days: 3,
        reminders_enabled: true,
      },
    })}`,
    `PUT recurring-expenses/decision {"account_id":"${id(1)}","merchant":"Synthetic Gym","dismissed":true}`,
  ]);
});

test("PFA1-130 rejected or invalid bills save nothing and say why", async () => {
  const wrongCurrency = await actionResult("acceptSuggestion", "refused", [
    acceptance,
    "INR",
  ]);
  assert.ok(wrongCurrency.errors.currency);
  assert.equal(
    (await actionResult("dismissSuggestion", "refused", ["../x", "Gym"]))
      .reason,
    "invalid",
  );
  assert.equal(writes.get("refused"), undefined);
  assert.match(
    (await actionResult("acceptSuggestion", "conflict", [acceptance, "USD"]))
      .errors.name,
    /already tracked/,
  );
  assert.ok(
    (await actionResult("acceptSuggestion", "rejected", [acceptance, "USD"]))
      .errors.timeZone,
  );
  assert.deepEqual(
    await actionResult("acceptSuggestion", "gone", [acceptance, "USD"]),
    { ok: false, reason: "missing" },
  );
  assert.deepEqual(
    await actionResult("dismissSuggestion", "down", [id(1), "Synthetic Gym"]),
    { ok: false, reason: "unavailable" },
  );
});
