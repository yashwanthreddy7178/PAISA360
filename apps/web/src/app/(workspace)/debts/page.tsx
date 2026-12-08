import { PlaidProductFallback } from "../../../components/plaid/product-fallback";
import { readAccounts } from "../accounts/account-data";
import { FeatureScreen } from "../_shell/feature-screen";
import { readFinance } from "../../../lib/finance-api";
import { DebtForecast } from "./debt-forecast";
import {
  type StoredDebt,
  forecastPrefill,
  linkableAccounts,
  todayUtc,
} from "./debt-view";
import styles from "./debts.module.css";
import { StoredDebts } from "./stored-debts";

export const metadata = { title: "Debts | Paisa360" };

export default async function DebtsPage() {
  const [debts, accounts] = await Promise.all([
    readFinance<StoredDebt[]>("debts?include_closed=true"),
    // Archived accounts too, so a debt still shows the account it was linked to.
    readAccounts({ includeArchived: true }),
  ]);
  const today = todayUtc();
  const stored = Array.isArray(debts) ? debts : null;
  const byId = new Map(
    (accounts ?? []).map((account) => [account.id, account]),
  );
  const prefills = (stored ?? [])
    .filter((debt) => !debt.closed_on)
    .map((debt) =>
      forecastPrefill(
        debt,
        debt.account_id ? byId.get(debt.account_id) : undefined,
        today,
      ),
    );

  return (
    <FeatureScreen
      feature={{
        title: "Debt repayment",
        description:
          "Track your debts and compare avalanche and snowball payoff estimates.",
      }}
      className={styles.screen}
    >
      <StoredDebts
        debts={stored}
        accounts={linkableAccounts(accounts ?? []).map(
          ({ id, name, currency }) => ({ id, name, currency }),
        )}
        accountNames={Object.fromEntries(
          (accounts ?? []).map(({ id, name }) => [id, name]),
        )}
        today={today}
      />
      <DebtForecast prefills={prefills} />
      <PlaidProductFallback product="liabilities" />
    </FeatureScreen>
  );
}
