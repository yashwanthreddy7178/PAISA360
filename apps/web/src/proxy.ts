import { type NextRequest, NextResponse } from "next/server";
import { sessionCookie, sessionRequest } from "./auth/session";

const noStore = { "Cache-Control": "private, no-store" };

async function checkSession(token: string) {
  const session = await sessionRequest("GET", token);
  if (session && session.status < 500 && session.status !== 429) return session;
  // A cold or recycled API instance can fail one request. Retry once.
  return sessionRequest("GET", token);
}

export async function proxy(request: NextRequest) {
  const token = request.cookies.get(sessionCookie)?.value;
  const session = token ? await checkSession(token) : null;

  if (session?.status === 204) {
    const response = NextResponse.next();
    response.headers.set("Cache-Control", noStore["Cache-Control"]);
    return response;
  }

  // Only a missing cookie or the API's 401 means the owner is signed out.
  if (!token || session?.status === 401) {
    const response = NextResponse.redirect(
      new URL("/signin", request.url),
      303,
    );
    response.headers.set("Cache-Control", noStore["Cache-Control"]);
    return response;
  }

  // The session couldn't be checked. Refuse the request without ending it.
  return new NextResponse(
    "Paisa360 is temporarily unavailable. Reload the page to try again.",
    {
      status: 503,
      headers: {
        ...noStore,
        "Content-Type": "text/plain; charset=utf-8",
        "Retry-After": "1",
      },
    },
  );
}

export const config = {
  matcher: [
    "/((?!_next/static/|_next/image$|signin$|signin/|manifest.webmanifest$|icon[12].png$|apple-icon.png$|favicon.ico$).*)",
  ],
};
