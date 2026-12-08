// Helpers for testing server actions in the built app against a synthetic API.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sendJson, sessionCookie } from "./app-server.mjs";

const manifestPath = new URL(
  "../../../apps/web/.next/server/server-reference-manifest.json",
  import.meta.url,
);

/**
 * Call the server action `name`, exported from a file ending in `file`, as the browser
 * would from `page`. Returns the response text.
 */
export async function callAction(base, page, file, name, token, args) {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const found = Object.entries(manifest.node).find(
    ([, entry]) =>
      entry.exportedName === name &&
      entry.filename.replaceAll("\\", "/").endsWith(file),
  );
  assert.ok(found, `${file} exports the server action ${name}`);
  const response = await fetch(`${base}${page}`, {
    method: "POST",
    headers: {
      "Next-Action": found[0],
      "Content-Type": "text/plain;charset=UTF-8",
      Accept: "text/x-component",
      Origin: base,
      Cookie: `${sessionCookie}=${token}`,
    },
    body: JSON.stringify(args),
  });
  assert.equal(response.status, 200);
  return response.text();
}

/** The `{ ok, ... }` result a server action returned. */
export async function actionResult(base, page, file, name, token, args) {
  const text = await callAction(base, page, file, name, token, args);
  const found = text.match(/\{"ok":(?:true|false)[^\n]*?\}(?=\n|$)/)?.[0];
  assert.ok(found, `${name} returned a result`);
  return JSON.parse(found);
}

/**
 * A synthetic API that records what reaches it, by session token.
 *
 * Reads go to `read(path, url, token)`: `undefined` answers 404 and `null` answers 503.
 * Writes are recorded as "METHOD path body". A token listed in `statuses` gets that
 * status; any other write gets `saved(path, body)` with 201 for POST and 200 otherwise.
 */
export function syntheticApi({ read, statuses = {}, saved = () => ({}) }) {
  const queries = new Map();
  const writes = new Map();
  const add = (map, token, line) =>
    map.set(token, [...(map.get(token) ?? []), line]);
  function handle(url, token, request, response) {
    let sent = "";
    request.on("data", (chunk) => (sent += chunk));
    request.on("end", () => {
      const path = url.pathname.replace("/api/v1/", "");
      if (request.method !== "GET") {
        add(writes, token, `${request.method} ${path} ${sent}`);
        const status = statuses[token];
        if (status) return response.writeHead(status).end();
        return sendJson(
          response,
          saved(path, sent),
          request.method === "POST" ? 201 : 200,
        );
      }
      add(queries, token, `${path}${url.search}`);
      const body = read(path, url, token);
      if (body === undefined) response.writeHead(404).end();
      else if (body === null) response.writeHead(503).end();
      else sendJson(response, body);
    });
  }
  return { handle, queries, writes };
}
