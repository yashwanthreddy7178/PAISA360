"use server";

import { cookies } from "next/headers";
import { apiUrl, sessionCookie } from "../../auth/session";

type AdvancedProducts = { liabilities: boolean; investments: boolean };

export async function getPlaidAdvancedCapabilities(): Promise<AdvancedProducts> {
  const unavailable = { liabilities: false, investments: false };
  const session = (await cookies()).get(sessionCookie)?.value;
  if (!session) return unavailable;
  try {
    const response = await fetch(apiUrl("/api/v1/plaid/capabilities"), {
      headers: { Authorization: `Bearer ${session}` },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) return unavailable;
    const flags = await response.json();
    return {
      liabilities: flags?.liabilities === true,
      investments: flags?.investments === true,
    };
  } catch {
    return unavailable;
  }
}
