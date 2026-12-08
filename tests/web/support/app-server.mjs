// Runs the built web app against a synthetic API for rendering tests.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export const sessionCookie = "__Host-paisa360-session";

function listen(server, port = 0) {
  return new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
}

async function freePort() {
  const server = createServer();
  await listen(server);
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export function sendJson(response, body, status = 200) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

/**
 * Start the API stub and `next start`. The stub accepts any bearer token as a session,
 * then passes other requests to `handle(url, token, request, response)`.
 */
export async function startApp(handle) {
  const api = createServer((request, response) => {
    const url = new URL(request.url, "http://api.test");
    const token = (request.headers.authorization ?? "").replace(/^Bearer /, "");
    if (url.pathname === "/api/v1/auth/session") {
      response.writeHead(token ? 204 : 401).end();
      return;
    }
    handle(url, token, request, response);
  });
  await listen(api);
  const port = await freePort();
  const base = `http://localhost:${port}`;
  const web = spawn(
    process.execPath,
    [
      fileURLToPath(
        new URL("../../../node_modules/next/dist/bin/next", import.meta.url),
      ),
      "start",
      "-p",
      String(port),
    ],
    {
      cwd: fileURLToPath(new URL("../../../apps/web/", import.meta.url)),
      env: {
        ...process.env,
        PAISA360_API_ORIGIN: `http://127.0.0.1:${api.address().port}`,
        PAISA360_WEB_ORIGIN: base,
      },
      stdio: "ignore",
    },
  );
  const stop = () => {
    web.kill();
    api.close();
  };
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      if ((await fetch(`${base}/signin`)).ok) return { base, stop };
    } catch {
      // Not listening yet.
    }
    await wait(500);
  }
  stop();
  throw new Error("The web app did not start within 60 seconds.");
}

/** Fetch a page as the signed-in owner. React's text separators are removed. */
export async function renderPage(base, path, token) {
  const response = await fetch(`${base}${path}`, {
    headers: { Cookie: `${sessionCookie}=${token}` },
    redirect: "manual",
  });
  const html = (await response.text()).replaceAll("<!-- -->", "");
  return { status: response.status, html };
}
