import { readAccounts } from "../accounts/account-data";
import { FeatureHeader } from "../_shell/feature-screen";
import { readFinance } from "../../../lib/finance-api";
import { ImportPanel } from "./import-panel";
import type { StoredDebt, Target } from "./import-view";
import styles from "./imports.module.css";

export const metadata = { title: "Documents | Paisa360" };

export default async function ImportsPage() {
  const [accounts, debts] = await Promise.all([
    readAccounts(),
    // Open debts only: a closed debt takes no new schedules.
    readFinance<StoredDebt[]>("debts"),
  ]);
  // Statements import into active manual accounts; linked accounts sync from Plaid.
  const statementTargets: Target[] | null = accounts
    ? accounts
        .filter(({ source }) => source === "manual")
        .map(({ id, name, currency }) => ({ id, name, currency }))
    : null;

  return (
    <div className={`feature-screen ${styles.screen}`}>
      <FeatureHeader
        title="Documents and imports"
        description="Import bank statements and repayment schedules"
      />
      <ImportPanel
        accounts={statementTargets}
        debts={Array.isArray(debts) ? debts : null}
      />
    </div>
  );
}
