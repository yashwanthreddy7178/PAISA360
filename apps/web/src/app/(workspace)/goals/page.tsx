import { FeatureScreen, type Feature } from "../feature-screen";
import styles from "./goals.module.css";

export const metadata = { title: "Goals | Paisa360" };

const feature = {
  title: "Financial goals",
  description: "Track contributions and target dates",
  action: "Create goal",
  metrics: [
    ["Active goals", "3", "Personal targets"],
    ["Total saved", "$4,200", "Across goals"],
    ["Monthly target", "$600", "Planned contributions"],
  ],
  sections: [
    {
      title: "Goal progress",
      progress: [
        ["Emergency fund", "$2,500 / $10,000", 25],
        ["Travel fund", "$1,200 / $2,000", 60],
        ["Debt-free milestone", "$500 / $5,000", 10],
      ],
    },
    {
      title: "Upcoming contributions",
      rows: [
        ["Emergency fund", "Dec 01", "$300"],
        ["Travel fund", "Dec 05", "$150"],
      ],
    },
  ],
} satisfies Feature;

export default function GoalsPage() {
  return <FeatureScreen feature={feature} className={styles.screen} />;
}
