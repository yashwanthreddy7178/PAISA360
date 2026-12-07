import type { components } from "@paisa360/api-client";
import Link from "next/link";
import { FeatureHeader } from "../feature-screen";
import { readFinance } from "./finance-api";
import { FinanceForm } from "./finance-form";
import styles from "./finance.module.css";

export const metadata = { title: "Financial workspace | Paisa360" };

const money = (amount: string | null | undefined, currency: string) =>
  amount == null ? "Unavailable" : `${currency} ${amount}`;

export default async function FinancePage() {
  const suggestions = await readFinance<components["schemas"]["Suggestion"][]>(
    "recurring-expenses/suggestions",
  );
  return (
    <div className={styles.screen}>
      <FeatureHeader
        title="Financial workspace"
        description="Review recurring bills."
      />
      <p>
        Balances, accounts and reports are on the <Link href="/">Overview</Link>
        , <Link href="/accounts">Accounts</Link> and{" "}
        <Link href="/reports">Reports</Link> pages. Record, categorize and split
        transactions on the <Link href="/transactions">Transactions</Link> page,
        pay on the <Link href="/income">Income</Link> page, and budgets on the{" "}
        <Link href="/budgets">Budgets</Link> page.
      </p>
      <section id="bills" className={styles.panel}>
        <h2>Bills and recurring expenses</h2>
        <p>
          Upcoming payments are on the <Link href="/">Overview</Link>.
        </p>
        <h3>Suggestions to review</h3>
        <p>These estimates are based on past charges.</p>
        {suggestions ? (
          suggestions.map((item) => (
            <FinanceForm
              key={`${item.account_id}-${item.merchant}`}
              operation="bill"
              label="Save decision"
            >
              <input type="hidden" name="account_id" value={item.account_id} />
              <input type="hidden" name="merchant" value={item.merchant} />
              <p>
                {item.merchant} · {money(item.amount, item.currency)} ·
                Estimated {item.next_on}
              </p>
              <label>
                Decision
                <select name="decision">
                  <option value="accept">Track as a bill</option>
                  <option value="dismiss">Dismiss suggestion</option>
                </select>
              </label>
            </FinanceForm>
          ))
        ) : (
          <p>Suggestions are temporarily unavailable.</p>
        )}
        {suggestions?.length === 0 && <p>No new suggestions.</p>}
      </section>
    </div>
  );
}
