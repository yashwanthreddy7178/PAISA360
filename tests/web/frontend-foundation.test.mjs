import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";

const web = new URL("../../apps/web/", import.meta.url);

test("startup config validates the optional browser API origin", () => {
  for (const [origin, valid] of [
    [undefined, true],
    ["http://127.0.0.1:8000", true],
    ["https://api.example.test/", true],
    ["", false],
    ["/api", false],
    ["https://user:synthetic@api.example.test", false],
    ["https://api.example.test/?token=synthetic", false],
    ["https://api.example.test/api", false],
    ["ftp://api.example.test", false],
  ]) {
    const env = { ...process.env };
    delete env.NEXT_PUBLIC_API_ORIGIN;
    if (origin !== undefined) env.NEXT_PUBLIC_API_ORIGIN = origin;

    const result = spawnSync(process.execPath, ["next.config.mjs"], {
      cwd: web,
      env,
      encoding: "utf8",
    });
    assert.ifError(result.error);
    assert.equal(result.status, valid ? 0 : 1, result.stderr);
    if (!valid) assert.match(result.stderr, /NEXT_PUBLIC_API_ORIGIN must be/);
  }
});

test("production browser output includes Tailwind and excludes the server canary", async () => {
  const canary = process.env.PAISA360_SERVER_CANARY;
  assert.ok(canary, "Set PAISA360_SERVER_CANARY to the synthetic build value.");

  const staticDir = new URL(".next/static/", web);
  const files = await readdir(staticDir, {
    recursive: true,
    withFileTypes: true,
  });
  let hasTailwind = false;
  for (const file of files.filter((entry) => entry.isFile())) {
    const contents = await readFile(`${file.parentPath}/${file.name}`);
    assert.ok(
      !contents.includes(canary),
      `Server canary found in ${file.name}`,
    );
    hasTailwind ||=
      file.name.endsWith(".css") && contents.includes(".font-semibold");
  }
  assert.ok(hasTailwind, "Expected generated Tailwind heading utility.");

  const renderDir = new URL(".next/server/app/", web);
  const rendered = await readdir(renderDir, {
    recursive: true,
    withFileTypes: true,
  });
  // Pages that load owner data render per request, so only static pages are here.
  // The sign-in page is always static.
  assert.ok(rendered.some((file) => file.name === "signin.html"));
  const pages = rendered.filter((entry) => /\.(html|rsc)$/.test(entry.name));
  assert.ok(pages.length > 1, "Expected prerendered pages to scan.");
  for (const file of pages) {
    const contents = await readFile(`${file.parentPath}/${file.name}`);
    assert.ok(
      !contents.includes(canary),
      `Server canary found in ${file.name}`,
    );
  }
});
