import { BillCalendar } from "./bill-calendar";
import { FeatureScreen, type Feature } from "../feature-screen";
import styles from "./bills.module.css";

export const metadata = { title: "Bills | Paisa360" };

const feature = {
  title: "Bills and subscriptions",
  description: "Upcoming obligations and recurring expenses",
  action: "Review recurring expenses",
  actionHref: "/finance#bills",
  metrics: [
    ["Due this month", "$640"],
    ["Recurring bills", "8", "Active"],
    ["Overdue", "0", "All current"],
  ],
} satisfies Feature;

export default function BillsPage() {
  return (
    <FeatureScreen feature={feature} className={styles.screen}>
      <BillCalendar />
    </FeatureScreen>
  );
}
