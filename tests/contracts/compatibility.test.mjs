import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const base = fileURLToPath(
  new URL("../../packages/contracts/openapi.json", import.meta.url),
);
const checkComponents = fileURLToPath(
  new URL("../../packages/contracts/check-components.mjs", import.meta.url),
);

function withRevision(context, mutate) {
  const directory = mkdtempSync(join(tmpdir(), "paisa360-contract-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const revision = join(directory, "openapi.json");
  const spec = JSON.parse(readFileSync(base, "utf8"));
  mutate(spec);
  writeFileSync(revision, JSON.stringify(spec));
  return revision;
}

test("an endpoint removal fails the compatibility check", (context) => {
  const revision = withRevision(
    context,
    (spec) => delete spec.paths["/api/v1/health/live"],
  );
  const result = spawnSync(
    process.env.OASDIFF ?? "oasdiff",
    ["breaking", "--fail-on", "WARN", base, revision],
    { encoding: "utf8" },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /\/api\/v1\/health\/live/);
});

test("changing an exported decimal string to a number fails the component check", (context) => {
  const revision = withRevision(context, (spec) => {
    spec.components.schemas.DecimalString = { type: "number" };
  });
  const result = spawnSync(
    process.execPath,
    [checkComponents, base, revision],
    {
      encoding: "utf8",
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /Published component changed: schemas\/DecimalString/,
  );
});
