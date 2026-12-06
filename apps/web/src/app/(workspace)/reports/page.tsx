import { FeatureScreen, type Feature } from "../feature-screen";
import styles from "./reports.module.css";

export const metadata = { title: "Reports | Paisa360" };

const feature = {
  title: "Reports and analytics",
  description: "Review financial trends and export results",
  action: "Export CSV",
  actionHref: "/finance#reports",
  metrics: [
    ["Net cash flow", "+$1,690", "November"],
    ["Savings rate", "34%"],
    ["Net worth", "$12,350", "USD equivalent"],
  ],
  sections: [
    {
      title: "Spending by category",
      progress: [
        ["Housing", "$1,200", 65],
        ["Groceries", "$360", 20],
        ["Transport", "$140", 8],
        ["Other", "$320", 18],
      ],
    },
    {
      title: "Available reports",
      rows: [
        ["Income vs expenses", "Monthly report", "CSV"],
        ["Net worth history", "Balance snapshots", "CSV"],
        ["Debt repayment", "Scenario report", "CSV"],
      ],
    },
  ],
} satisfies Feature;

export default function ReportsPage() {
  return (
    <FeatureScreen feature={feature} className={styles.screen}>
      <ul className="feature-chips" aria-label="Report period and currency">
        <li>Monthly</li>
        <li>November 2026</li>
        <li>USD base currency</li>
      </ul>
    </FeatureScreen>
  );
}
