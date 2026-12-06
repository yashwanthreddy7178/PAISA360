import "server-only";

export const webOrigin = process.env.PAISA360_WEB_ORIGIN;
export const secureCookie =
  process.env.NODE_ENV === "production" || webOrigin?.startsWith("https://");
export const sessionCookie = secureCookie
  ? "__Host-paisa360-session"
  : "paisa360-session";

export function apiUrl(path: string) {
  return new URL(
    path,
    process.env.PAISA360_API_ORIGIN ?? "http://127.0.0.1:8000",
  );
}

export async function sessionRequest(
  method: "GET" | "POST" | "DELETE",
  token?: string,
  credentials?: { email: string; password: string },
) {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (credentials) headers.set("Content-Type", "application/json");

  try {
    return await fetch(apiUrl("/api/v1/auth/session"), {
      method,
      headers,
      body: credentials && JSON.stringify(credentials),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(7000),
    });
  } catch {
    return null;
  }
}
