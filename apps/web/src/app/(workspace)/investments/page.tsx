import { FeatureScreen, type Feature } from "../feature-screen";
import { PlaidProductFallback } from "../../../components/plaid-product-fallback";
import styles from "./investments.module.css";

export const metadata = { title: "Investments | Paisa360" };

const feature = {
  title: "Investments",
  description: "Track holdings, cost basis and allocation",
  action: "Add holding",
  metrics: [
    ["Portfolio value", "$16,400"],
    ["Cost basis", "$14,800", "Original cost"],
    ["Unrealized gain", "+$1,600"],
  ],
  sections: [
    {
      title: "Portfolio allocation",
      progress: [
        ["Equities", "60%", 60],
        ["Fixed income", "25%", 25],
        ["Cash", "15%", 15],
      ],
    },
    {
      title: "Holdings",
      rows: [
        ["Broad market ETF", "USD · Manual price", "$9,840"],
        ["Bond fund", "USD · Manual price", "$4,100"],
        ["Cash", "USD · Manual balance", "$2,460"],
      ],
    },
  ],
} satisfies Feature;

export default function InvestmentsPage() {
  return (
    <FeatureScreen feature={feature} className={styles.screen}>
      <PlaidProductFallback product="investments" />
    </FeatureScreen>
  );
}
