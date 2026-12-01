"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  secureCookie,
  sessionCookie,
  sessionRequest,
  webOrigin,
} from "../../auth/session";

async function sameOrigin() {
  const requestHeaders = await headers();
  const origin = URL.parse(requestHeaders.get("origin") ?? "");
  if (!origin || !["http:", "https:"].includes(origin.protocol)) return false;
  if (webOrigin) return origin.origin === URL.parse(webOrigin)?.origin;

  return (
    ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname) &&
    origin.host === requestHeaders.get("host")
  );
}

export async function signIn(
  _previous: string,
  form: FormData,
): Promise<string> {
  if (!(await sameOrigin())) return "Open the sign-in page and try again.";

  const email = form.get("email");
  const password = form.get("password");
  if (typeof email !== "string" || typeof password !== "string") {
    return "Enter your email and password.";
  }

  const jar = await cookies();
  const response = await sessionRequest("POST", jar.get(sessionCookie)?.value, {
    email: email.trim(),
    password,
  });
  if (response?.status === 429) return "Too many attempts. Try again later.";
  if (response?.status === 401 || response?.status === 422) {
    return "Sign-in failed. Check your email and password.";
  }
  if (!response?.ok) return "Sign-in is temporarily unavailable.";

  const { token, expires_in } = (await response.json()) as {
    token: string;
    expires_in: number;
  };
  jar.set(sessionCookie, token, {
    httpOnly: true,
    secure: secureCookie,
    sameSite: "lax",
    path: "/",
    maxAge: expires_in,
  });
  redirect("/overview");
}

export async function signOut(): Promise<string> {
  if (!(await sameOrigin())) return "Open Settings and try again.";

  const jar = await cookies();
  const token = jar.get(sessionCookie)?.value;
  if (token) {
    const response = await sessionRequest("DELETE", token);
    if (response?.status !== 204) return "Sign-out failed. Please try again.";
    jar.set(sessionCookie, "", {
      httpOnly: true,
      secure: secureCookie,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
  }
  redirect("/signin");
}
