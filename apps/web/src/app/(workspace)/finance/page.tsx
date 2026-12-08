import Link from "next/link";
import { FeatureHeader } from "../feature-screen";
import styles from "./finance.module.css";

export const metadata = { title: "Financial workspace | Paisa360" };

// Every form has moved to its own page. PFA1-131 removes this page.
export default function FinancePage() {
  return (
    <div className={styles.screen}>
      <FeatureHeader
        title="Financial workspace"
        description="Everything here has moved to its own page."
      />
      <ul className={styles.panel}>
        <li>
          Record, categorize and split transactions on{" "}
          <Link href="/transactions">Transactions</Link>.
        </li>
        <li>
          Record pay and receipts on <Link href="/income">Income</Link>.
        </li>
        <li>
          Set budget targets on <Link href="/budgets">Budgets</Link>.
        </li>
        <li>
          Review recurring-expense suggestions on{" "}
          <Link href="/bills">Bills</Link>.
        </li>
        <li>
          See balances, accounts and reports on the{" "}
          <Link href="/">Overview</Link>, <Link href="/accounts">Accounts</Link>{" "}
          and <Link href="/reports">Reports</Link>.
        </li>
      </ul>
    </div>
  );
}
