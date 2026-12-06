"use server";

import { cookies } from "next/headers";
import { apiUrl, sessionCookie } from "../../../../auth/session";

type Failure = "session" | "unavailable" | "rejected";
type Result<T> = { ok: true; data: T } | { ok: false; reason: Failure };
type ConnectionPath = `/api/v1/plaid/connections/${string}`;
const connectionRoot = "/api/v1/plaid/connections";
const connectionIdPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

export type PlaidConnection = {
  connection_id: string;
  institution: string;
  status: "connected" | "repair_required" | "disconnected";
  consent_expires_at: string | null;
};

async function plaidRequest(
  path:
    | "/api/v1/plaid/link-token"
    | "/api/v1/plaid/exchange-public-token"
    | typeof connectionRoot
    | ConnectionPath,
  payload?: { public_token: string },
  method: "GET" | "POST" | "DELETE" = "POST",
): Promise<Result<unknown>> {
  const session = (await cookies()).get(sessionCookie)?.value;
  if (!session) return { ok: false, reason: "session" };

  try {
    const headers = new Headers({ Authorization: `Bearer ${session}` });
    if (payload) headers.set("Content-Type", "application/json");
    const response = await fetch(apiUrl(path), {
      method,
      headers,
      body: payload && JSON.stringify(payload),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 401) return { ok: false, reason: "session" };
    if ([404, 409, 422, 502].includes(response.status)) {
      return { ok: false, reason: "rejected" };
    }
    if (response.ok)
      return {
        ok: true,
        data: response.status === 204 ? null : await response.json(),
      };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  return { ok: false, reason: "unavailable" };
}

export async function createLinkToken(): Promise<Result<string>> {
  return linkToken(await plaidRequest("/api/v1/plaid/link-token"));
}

function linkToken(result: Result<unknown>): Result<string> {
  if (!result.ok) return result;
  const { data } = result;
  if (
    data &&
    typeof data === "object" &&
    "link_token" in data &&
    typeof data.link_token === "string" &&
    data.link_token
  ) {
    return { ok: true, data: data.link_token };
  }
  return { ok: false, reason: "unavailable" };
}

function validConnectionId(connectionId: string) {
  return (
    typeof connectionId === "string" && connectionIdPattern.test(connectionId)
  );
}

export async function listPlaidConnections(): Promise<
  Result<PlaidConnection[]>
> {
  const result = await plaidRequest(connectionRoot, undefined, "GET");
  if (!result.ok) return result;
  if (!Array.isArray(result.data)) return { ok: false, reason: "unavailable" };
  return { ok: true, data: result.data as PlaidConnection[] };
}

export async function createRepairToken(
  connectionId: string,
): Promise<Result<string>> {
  if (!validConnectionId(connectionId))
    return { ok: false, reason: "rejected" };
  return linkToken(
    await plaidRequest(`${connectionRoot}/${connectionId}/repair-token`),
  );
}

export async function completePlaidRepair(
  connectionId: string,
): Promise<Result<unknown>> {
  if (!validConnectionId(connectionId))
    return { ok: false, reason: "rejected" };
  return plaidRequest(`${connectionRoot}/${connectionId}/repair`);
}

export async function disconnectPlaidConnection(
  connectionId: string,
): Promise<Result<unknown>> {
  if (!validConnectionId(connectionId))
    return { ok: false, reason: "rejected" };
  return plaidRequest(`${connectionRoot}/${connectionId}`, undefined, "DELETE");
}

export async function exchangePublicToken(
  publicToken: string,
): Promise<Result<string>> {
  if (
    typeof publicToken !== "string" ||
    !publicToken ||
    publicToken.length > 512
  ) {
    return { ok: false, reason: "rejected" };
  }
  const result = await plaidRequest("/api/v1/plaid/exchange-public-token", {
    public_token: publicToken,
  });
  if (!result.ok) return result;
  const { data } = result;
  if (
    data &&
    typeof data === "object" &&
    "connection_id" in data &&
    typeof data.connection_id === "string" &&
    data.connection_id
  ) {
    return { ok: true, data: data.connection_id };
  }
  return { ok: false, reason: "unavailable" };
}
