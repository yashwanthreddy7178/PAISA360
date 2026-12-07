import type { components } from "@paisa360/api-client";
import Link from "next/link";
import { FeatureHeader } from "../feature-screen";
import { readFinance } from "./finance-api";
import { FinanceForm } from "./finance-form";
import styles from "./finance.module.css";

export const metadata = { title: "Financial workspace | Paisa360" };

type Schema = components["schemas"];
type Category = Schema["CategoryView"];
type Filters = Record<string, string | string[] | undefined>;

const money = (amount: string | null | undefined, currency: string) =>
  amount == null ? "Unavailable" : `${currency} ${amount}`;

function Input({
  label,
  name,
  type = "text",
  value,
  optional = false,
}: {
  label: string;
  name: string;
  type?: string;
  value?: string;
  optional?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        name={name}
        type={type}
        defaultValue={value}
        required={!optional}
      />
    </label>
  );
}

function Currency({ value = "USD" }: { value?: string }) {
  return (
    <label>
      Currency
      <select name="currency" defaultValue={value}>
        <option>USD</option>
        <option>INR</option>
      </select>
    </label>
  );
}

function Categories({
  categories,
  name = "category_id",
  value = "",
  optional = false,
}: {
  categories: Category[];
  name?: string;
  value?: string;
  optional?: boolean;
}) {
  return (
    <label>
      Category
      <select name={name} defaultValue={value} required={!optional}>
        <option value="">
          {optional ? "Uncategorized" : "Choose a category"}
        </option>
        {categories.map((category) => (
          <option key={category.id} value={category.id}>
            {category.name} ({category.kind})
          </option>
        ))}
      </select>
    </label>
  );
}

export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<Filters>;
}) {
  const query = await searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const month =
    typeof query.month === "string" ? query.month : today.slice(0, 7);
  const [categories, budgets, suggestions] = await Promise.all([
    readFinance<Category[]>("categories"),
    readFinance<Schema["BudgetActual"][]>(
      `budgets?${new URLSearchParams({ month: `${month}-01` })}`,
    ),
    readFinance<Schema["Suggestion"][]>("recurring-expenses/suggestions"),
  ]);
  const expenses =
    categories?.filter((category) => category.kind === "expense") ?? [];
  return (
    <div className={styles.screen}>
      <FeatureHeader
        title="Financial workspace"
        description="Record budgets and recurring bills."
      />
      <p>
        Balances, accounts and reports are on the <Link href="/">Overview</Link>
        , <Link href="/accounts">Accounts</Link> and{" "}
        <Link href="/reports">Reports</Link> pages. Record, categorize and split
        transactions on the <Link href="/transactions">Transactions</Link> page,
        and pay on the <Link href="/income">Income</Link> page.
      </p>
      <nav aria-label="Financial workspace sections" className={styles.links}>
        <a href="#budgets">Budgets</a>
        <a href="#bills">Bills</a>
      </nav>
      <section id="budgets" className={styles.panel}>
        <h2>Monthly budgets</h2>
        <form action="/finance#budgets" className={styles.form}>
          <Input label="View month" name="month" type="month" value={month} />
          <button type="submit">View budgets</button>
        </form>
        {budgets && categories ? (
          <>
            <FinanceForm operation="budget" label="Set budget target">
              <Categories categories={expenses} />
              <Input
                label="Target month"
                name="month"
                type="month"
                value={month}
              />
              <Currency />
              <Input label="Planned amount" name="planned" />
              <label>
                <input type="checkbox" name="rollover" value="yes" /> Carry
                unused funds from the prior month
              </label>
            </FinanceForm>
            {budgets.length === 0 ? (
              <p>No targets for this month.</p>
            ) : (
              <ul>
                {budgets.map((item) => (
                  <li key={`${item.category_id}-${item.currency}`}>
                    {item.category} · Planned{" "}
                    {money(item.planned, item.currency)} · Actual{" "}
                    {money(item.actual, item.currency)} · Carried{" "}
                    {money(item.carried, item.currency)} · Variance{" "}
                    {money(item.variance, item.currency)}
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <p>The selected month is unavailable.</p>
        )}
      </section>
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
