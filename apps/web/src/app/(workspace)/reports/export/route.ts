import { type NextRequest } from "next/server";
import { financeRequest } from "../../../../lib/finance-api";

export async function GET(request: NextRequest) {
  const params = new URLSearchParams();
  for (const key of ["start", "end", "currency"]) {
    params.set(key, request.nextUrl.searchParams.get(key) ?? "");
  }
  params.set("format", "csv");
  const response = await financeRequest(`reports/financial?${params}`);
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (!response?.ok) {
    return new Response("The financial report could not be exported.", {
      status: response?.status ?? 503,
      headers,
    });
  }
  return new Response(response.body, {
    headers: {
      ...headers,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="paisa360-report.csv"',
    },
  });
}
