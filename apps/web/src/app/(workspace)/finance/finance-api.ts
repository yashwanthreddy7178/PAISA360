import "server-only";

import { cookies } from "next/headers";
import { apiUrl, sessionCookie } from "../../../auth/session";

export async function financeRequest(path: string, init?: RequestInit) {
  const token = (await cookies()).get(sessionCookie)?.value;
  if (!token) return null;
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init?.body) headers.set("Content-Type", "application/json");
  try {
    return await fetch(apiUrl(`/api/v1/${path}`), {
      ...init,
      headers,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return null;
  }
}

export async function readFinance<T>(path: string): Promise<T | null> {
  const response = await financeRequest(path);
  return response?.ok ? ((await response.json()) as T) : null;
}
