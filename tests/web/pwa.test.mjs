import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const output = new URL("../../apps/web/.next/server/app/", import.meta.url);

test("workspace pages declare an install manifest and accessible document metadata", async () => {
  // dashboard.test.mjs, accounts.test.mjs, transactions.test.mjs and debts.test.mjs
  // check the same metadata on the pages that render per request.
  for (const page of ["settings", "assistant", "accounts/connect"]) {
    const html = await readFile(new URL(`${page}.html`, output), "utf8");
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<title>(?:[^<]+ \| )?Paisa360<\/title>/);
    assert.match(html, /<link rel="manifest" href="\/manifest.webmanifest"/);
    assert.match(html, /<meta name="theme-color" content="#126b57"/);
    assert.match(html, /href="#workspace-content"[^>]*>Skip to content<\/a>/);
  }
});

test("install manifest has a standalone start URL and two built PNG icons", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("manifest.webmanifest.body", output), "utf8"),
  );
  assert.equal(manifest.name, "Paisa360");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
  assert.deepEqual(
    manifest.icons.map(({ sizes }) => sizes),
    ["192x192", "512x512"],
  );

  for (const { src, sizes, type } of manifest.icons) {
    assert.equal(type, "image/png");
    const file = await readFile(new URL(`${src.slice(1)}.body`, output));
    assert.equal(file.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(`${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`, sizes);
  }
});
