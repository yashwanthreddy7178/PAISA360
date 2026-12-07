import { readFinance } from "../finance/finance-api";
import { type AccountSummary, todayUtc } from "./account-view";
import { Accounts } from "./accounts";
import "./accounts.css";

export const metadata = { title: "Accounts | Paisa360" };

const PAGE_SIZE = 100;
const MAX_PAGES = 20;

// Every active account, following the API's ID cursor. Null if any page fails.
async function readAccounts(): Promise<AccountSummary[] | null> {
  const accounts: AccountSummary[] = [];
  let after = "";
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await readFinance<AccountSummary[]>(
      `accounts?limit=${PAGE_SIZE}${after && `&after=${encodeURIComponent(after)}`}`,
    );
    if (!Array.isArray(rows)) return null;
    accounts.push(...rows);
    if (rows.length < PAGE_SIZE) break;
    after = rows[rows.length - 1].id;
  }
  return accounts;
}

export default async function AccountsPage() {
  // The API checks opening dates against the UTC date, so the form does too.
  return <Accounts accounts={await readAccounts()} today={todayUtc()} />;
}
