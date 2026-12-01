import { type NextRequest, NextResponse } from "next/server";
import { apiUrl, sessionCookie } from "../../../../auth/session";

const privateHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  const format = request.nextUrl.searchParams.get("format");
  if (format !== "csv" && format !== "json") {
    return new Response("Choose CSV or JSON.", {
      status: 400,
      headers: privateHeaders,
    });
  }
  const signIn = () =>
    NextResponse.redirect(new URL("/signin", request.url), {
      status: 303,
      headers: privateHeaders,
    });
  const token = request.cookies.get(sessionCookie)?.value;
  if (!token) return signIn();

  try {
    const url = apiUrl("/api/v1/exports/financial");
    url.searchParams.set("format", format);
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      redirect: "error",
      signal: request.signal,
    });
    if (response.status === 401) return signIn();
    if (response.ok) {
      return new Response(response.body, {
        headers: {
          ...privateHeaders,
          "Content-Type":
            format === "csv" ? "text/csv; charset=utf-8" : "application/json",
          "Content-Disposition": `attachment; filename="paisa360-financial.${format}"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
  } catch {
    // Keep upstream connection details server-side.
  }
  return new Response("Financial export is temporarily unavailable.", {
    status: 503,
    headers: privateHeaders,
  });
}
