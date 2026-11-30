import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const build = new URL("../../apps/web/.next/server/app/", import.meta.url);

test("TC-FE-002 overview shows original currency, freshness, and unavailable balances", async () => {
  for (const page of ["index.html", "overview.html"]) {
    const html = await readFile(new URL(page, build), "utf8");
    assert.doesNotMatch(
      html,
      /illustrative data|demo workspace|sample snapshot/i,
    );
    assert.match(
      html,
      /<dt>Additional account balance<\/dt><dd><span class="ui-money">Unavailable<\/span><\/dd>/,
    );
    assert.match(html, /\$12,350\.00/);
    assert.match(html, /₹2,92,500\.00/);
    assert.match(html, /<time datetime="2026-11-28">/i);
    assert.match(html, /href="\/bills"[^>]*>View payment calendar<\/a>/);
  }
});

test("TC-FE-001 cash flow has a keyboard-operable text equivalent", async () => {
  const html = await readFile(new URL("overview.html", build), "utf8");
  assert.match(html, /class="dashboard-chart" aria-hidden="true"/);
  const equivalent = html.match(
    /<details><summary>View monthly cash flow values<\/summary>(.*?)<\/details>/,
  )?.[1];
  assert.ok(equivalent);
  assert.match(
    equivalent,
    /<caption[^>]*>Monthly net cash flow in US dollars<\/caption>/,
  );
  assert.equal([...equivalent.matchAll(/scope="row"/g)].length, 12);
  assert.match(equivalent, /\$1,590\.00/);
});
