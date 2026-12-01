import { type NextRequest, NextResponse } from "next/server";
import { sessionCookie, sessionRequest } from "./auth/session";

export async function proxy(request: NextRequest) {
  const token = request.cookies.get(sessionCookie)?.value;
  const session = token && (await sessionRequest("GET", token));

  if (!session || session.status !== 204) {
    const response = NextResponse.redirect(
      new URL("/signin", request.url),
      303,
    );
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  const response = NextResponse.next();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static/|_next/image$|signin$|signin/|manifest.webmanifest$|icon[12].png$|apple-icon.png$|favicon.ico$).*)",
  ],
};
