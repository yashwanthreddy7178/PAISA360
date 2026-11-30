import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("TC-FE-002 accounts show the snapshot, country groups, and original currencies", async () => {
  const html = await readFile(
    new URL("../../apps/web/.next/server/app/accounts.html", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(html, /demo account|illustrative data|simulate failure/i);
  assert.match(
    html,
    /<a[^>]*href="\/accounts\/connect"[^>]*>Connect account<\/a>/,
  );
  assert.match(html, /aria-label="Account summary"/);
  assert.match(html, /<h2>United States<\/h2>/);
  assert.match(html, /<h2>India<\/h2>/);
  assert.match(html, /\$8,450\.00/);
  assert.match(html, /\$4,250\.00/);
  assert.match(html, /\$4,200\.00/);
  assert.match(html, /₹8,50,000\.00/);
  assert.match(html, /class="sr-only">INR<\/span>/);
  assert.match(html, /Synced today/);
  assert.match(html, /aria-label="Actions for Education loan"/);
  assert.doesNotMatch(html, /aria-label="Disconnect/);
  assert.match(html, /<dialog[^>]*aria-labelledby="account-dialog-title"/);
});
