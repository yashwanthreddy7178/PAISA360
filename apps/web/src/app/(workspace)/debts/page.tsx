import { Button } from "../../../components/ui/form";
import { PlaidProductFallback } from "../../../components/plaid-product-fallback";
import { FeatureScreen, type Feature } from "../feature-screen";
import styles from "./debts.module.css";

export const metadata = { title: "Debts | Paisa360" };

const feature = {
  title: "Debt repayment",
  description: "Compare repayment strategies",
  metrics: [
    ["Total outstanding", "$12,500", "USD equivalent"],
    ["Monthly minimums", "$340"],
    ["Extra repayment", "$500", "Monthly plan"],
  ],
  sections: [
    {
      title: "Your debts",
      rows: [
        ["Credit card", "APR 24% · Minimum $125", "$2,500"],
        [
          "Education loan",
          "INR · EMI tracked manually · APR unavailable",
          "₹850,000",
        ],
      ],
    },
  ],
} satisfies Feature;

export default function DebtsPage() {
  return (
    <FeatureScreen feature={feature} className={styles.screen}>
      <RepaymentStrategy />
      <PlaidProductFallback product="liabilities" />
    </FeatureScreen>
  );
}

function RepaymentStrategy() {
  return (
    <section className="feature-card feature-panel">
      <h2>Repayment strategy</h2>
      <div
        className="feature-chips"
        aria-label="Repayment strategies"
        role="group"
      >
        <Button disabled>Avalanche</Button>
        <Button disabled>Snowball</Button>
        <Button disabled>Custom</Button>
      </div>
      <div className={`feature-callout ${styles.projection}`}>
        <h3>Projected balance unavailable</h3>
        <p>Enter the APR for each debt to compare forecasts.</p>
      </div>
      <p>Forecasts depend on APR, minimum payments, and exchange rates.</p>
    </section>
  );
}
