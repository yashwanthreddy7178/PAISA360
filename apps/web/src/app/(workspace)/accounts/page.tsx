import { readAccounts } from "./account-data";
import { todayUtc } from "./account-view";
import { Accounts } from "./accounts";
import "./accounts.css";

export const metadata = { title: "Accounts | Paisa360" };

export default async function AccountsPage() {
  // The API checks opening dates against the UTC date, so the form does too.
  return <Accounts accounts={await readAccounts()} today={todayUtc()} />;
}
