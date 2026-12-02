import { FeatureScreen, type Feature } from "../feature-screen";
import styles from "./budgets.module.css";

export const metadata = { title: "Budgets | Paisa360" };

const feature = {
  title: "Monthly budgets",
  description: "Plan spending and compare actuals",
  action: "New budget",
  actionHref: "/finance#budgets",
  metrics: [
    ["Planned", "$3,500", "November"],
    ["Spent", "$2,460", "Posted expenses"],
    ["Remaining", "$1,040", "30% available"],
  ],
  sections: [
    {
      title: "Category allocations",
      progress: [
        ["Housing", "$1,200 / $1,300", 92],
        ["Groceries", "$360 / $500", 72],
        ["Transport", "$140 / $300", 47],
        ["Dining", "$180 / $250", 72],
        ["Utilities", "$210 / $300", 70],
      ],
    },
    {
      title: "Upcoming budget review",
      rows: [
        ["Groceries", "Budget threshold approaching", "72%"],
        ["Housing", "Remaining allocation", "$100"],
      ],
    },
  ],
} satisfies Feature;

export default function BudgetsPage() {
  return <FeatureScreen feature={feature} className={styles.screen} />;
}
