import { PlaidProductFallback } from "../../../components/plaid-product-fallback";
import { FeatureScreen } from "../feature-screen";
import { DebtForecast } from "./debt-forecast";
import styles from "./debts.module.css";

export const metadata = { title: "Debts | Paisa360" };

export default function DebtsPage() {
  return (
    <FeatureScreen
      feature={{
        title: "Debt repayment",
        description: "Compare avalanche and snowball payoff estimates.",
      }}
      className={styles.screen}
    >
      <DebtForecast />
      <PlaidProductFallback product="liabilities" />
    </FeatureScreen>
  );
}
