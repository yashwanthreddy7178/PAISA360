import "server-only";

import { readFinance } from "../../../lib/finance-api";
import type { AccountSummary } from "./account-view";

const PAGE_SIZE = 100;
const MAX_PAGES = 20;

/** Every account, following the API's ID cursor. Null if any page fails. */
export async function readAccounts({
  includeArchived = false,
}: { includeArchived?: boolean } = {}): Promise<AccountSummary[] | null> {
  const accounts: AccountSummary[] = [];
  let after = "";
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (includeArchived) query.set("include_archived", "true");
    if (after) query.set("after", after);
    const rows = await readFinance<AccountSummary[]>(`accounts?${query}`);
    if (!Array.isArray(rows)) return null;
    accounts.push(...rows);
    if (rows.length < PAGE_SIZE) break;
    after = rows[rows.length - 1].id;
  }
  return accounts;
}
