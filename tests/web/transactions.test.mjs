import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  filterTransactions,
  readFilters,
} from "../../apps/web/src/app/(workspace)/transactions/transaction-fixture.ts";

test("TC-FE-005 restores transaction filters from the URL and combines them", () => {
  const filters = readFilters(
    "?month=2026-11&account=Credit+card&category=Groceries&q=gRoCeRy",
  );
  assert.deepEqual(
    filterTransactions(filters).map(({ id }) => id),
    ["groceries"],
  );
  assert.deepEqual(
    filterTransactions(readFilters("?month=2026-10")).map(({ id }) => id),
    ["october-rent"],
  );
  assert.deepEqual(filterTransactions(readFilters("?q=no-results")), []);
  assert.deepEqual(
    readFilters("?month=bad&account=bad&category=bad"),
    readFilters(""),
  );
});

test("TC-FE-005 transfers appear for both involved accounts", () => {
  for (const account of ["Checking", "Credit+card"]) {
    const entries = filterTransactions(
      readFilters(`?account=${account}&category=Internal+transfer`),
    );
    assert.deepEqual(
      entries.map(({ id }) => id),
      ["repayment"],
    );
  }
});

test("transactions render a monthly summary, labeled filters and transfer activity", async () => {
  const html = await readFile(
    new URL(
      "../../apps/web/.next/server/app/transactions.html",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(html, /aria-label="November 2026 totals"/);
  assert.match(html, /\$4,900\.00/);
  assert.match(html, /Excluded from spending/);
  for (const label of ["Account", "Month", "Category", "Search transactions"]) {
    assert.ok(html.includes(`aria-label="${label}"`));
  }
  assert.match(html, /Card repayment<\/h3><p>Internal transfer/);
  assert.match(
    html,
    /href="\/finance#activity"[^>]*>Manage posted transactions<\/a>/,
  );
});
