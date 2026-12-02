import type { components } from "@paisa360/api-client";
import Link from "next/link";
import { FeatureHeader } from "../feature-screen";
import { readFinance } from "./finance-api";
import { FinanceForm, RepeatingAmounts } from "./finance-form";
import styles from "./finance.module.css";

export const metadata = { title: "Financial workspace | Paisa360" };

type Schema = components["schemas"];
type Category = Schema["CategoryView"];
type Account = Schema["ManualAccount"];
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

function Kind() {
  return (
    <label>
      Type
      <select name="kind">
        <option value="expense">Expense</option>
        <option value="income">Income</option>
      </select>
    </label>
  );
}

function Accounts({ accounts }: { accounts: Account[] }) {
  return (
    <label>
      Account
      <select name="account_id" required>
        <option value="">Choose an account</option>
        {accounts
          .filter((account) => !account.archived_on)
          .map((account) => (
            <option key={account.id} value={account.id}>
              {account.name} ({account.currency})
            </option>
          ))}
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
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const month =
    typeof query.month === "string" ? query.month : today.slice(0, 7);
  const start =
    typeof query.start === "string" ? query.start : `${today.slice(0, 7)}-01`;
  const end =
    typeof query.end === "string"
      ? query.end
      : new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);
  const currency = query.currency === "INR" ? "INR" : "USD";
  const reportQuery = new URLSearchParams({ start, end, currency });
  const cursor = typeof query.after === "string" ? query.after : "";
  const selected =
    typeof query.transaction === "string" &&
    /^[a-f0-9-]{36}$/i.test(query.transaction)
      ? query.transaction
      : "";
  const transactionQuery = new URLSearchParams({ limit: "50" });
  if (cursor) transactionQuery.set("after", cursor);
  const activityLink = (updates: Record<string, string>) =>
    `/finance?${new URLSearchParams({ start, end, currency, month, ...updates })}#activity`;
  const [
    accounts,
    categories,
    transactions,
    payroll,
    budgets,
    suggestions,
    dashboard,
    report,
    split,
  ] = await Promise.all([
    readFinance<Account[]>("manual-accounts?limit=100"),
    readFinance<Category[]>("categories"),
    readFinance<Schema["TransactionView"][]>(
      `transactions?${transactionQuery}`,
    ),
    readFinance<Schema["PayrollView"][]>("payroll"),
    readFinance<Schema["BudgetActual"][]>(
      `budgets?${new URLSearchParams({ month: `${month}-01` })}`,
    ),
    readFinance<Schema["Suggestion"][]>("recurring-expenses/suggestions"),
    readFinance<Schema["Dashboard"]>(`dashboard?currency=${currency}`),
    readFinance<Schema["Report"]>(`reports/financial?${reportQuery}`),
    selected
      ? readFinance<Schema["Allocations"]>(`transactions/${selected}/splits`)
      : null,
  ]);
  const expenses =
    categories?.filter((category) => category.kind === "expense") ?? [];
  const close = dashboard?.report.closing_net_worth;
  return (
    <div className={styles.screen}>
      <FeatureHeader
        title="Financial workspace"
        description="Manage accounts, posted activity, and financial reports."
      />
      <nav aria-label="Financial workspace sections" className={styles.links}>
        <a href="#balances">Overview</a>
        <a href="#manual-accounts">Accounts</a>
        <a href="#activity">Transactions</a>
        <a href="#payroll">Payroll</a>
        <a href="#budgets">Budgets</a>
        <a href="#bills">Bills</a>
        <a href="#reports">Reports</a>
      </nav>
      <section id="balances" className={styles.panel}>
        <h2>Overview</h2>
        {dashboard ? (
          <>
            <dl className={styles.metrics}>
              <div>
                <dt>Assets</dt>
                <dd>{money(close?.assets, currency)}</dd>
              </div>
              <div>
                <dt>Liabilities</dt>
                <dd>{money(close?.liabilities, currency)}</dd>
              </div>
              <div>
                <dt>Net worth</dt>
                <dd>{money(close?.net_worth, currency)}</dd>
              </div>
              <div>
                <dt>Posted income this month</dt>
                <dd>{money(dashboard.report.income, currency)}</dd>
              </div>
              <div>
                <dt>Posted expenses this month</dt>
                <dd>{money(dashboard.report.expenses, currency)}</dd>
              </div>
            </dl>
            {!close?.complete && (
              <p>
                Valuation is incomplete. Review missing balances, account types,
                and exchange rates.
              </p>
            )}
            <ul>
              {close?.accounts.map((account) => (
                <li key={account.account_id}>
                  {account.name} · {money(account.amount, account.currency)} ·{" "}
                  {account.source} · {account.status}
                  {account.effective_at && (
                    <>
                      {" "}
                      ·{" "}
                      <time dateTime={account.effective_at}>
                        {account.effective_at.slice(0, 10)}
                      </time>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>Overview is temporarily unavailable.</p>
        )}
      </section>
      <section id="manual-accounts" className={styles.panel}>
        <h2>Manual accounts</h2>
        {accounts ? (
          <>
            <FinanceForm operation="account" label="Create account">
              <Input label="Account name" name="name" />
              <label>
                Type
                <select name="kind">
                  <option value="asset">Asset</option>
                  <option value="liability">Liability</option>
                </select>
              </label>
              <Currency />
              <Input label="Opening balance" name="opening_balance" />
              <Input
                label="Opened on"
                name="opened_on"
                type="date"
                value={today}
              />
            </FinanceForm>
            {accounts.map((account) => (
              <details key={account.id}>
                <summary>
                  {account.name} · {money(account.balance, account.currency)}
                  {account.archived_on ? " · Archived" : ""}
                </summary>
                <p>
                  {account.kind} · Opened {account.opened_on} with{" "}
                  {money(account.opening_balance, account.currency)}
                </p>
                <FinanceForm operation="account-update">
                  <input type="hidden" name="id" value={account.id} />
                  <Input
                    label="Account name"
                    name="name"
                    value={account.name}
                  />
                  <label>
                    <input
                      type="checkbox"
                      name="archive"
                      value="yes"
                      defaultChecked={Boolean(account.archived_on)}
                    />{" "}
                    Archived
                  </label>
                </FinanceForm>
              </details>
            ))}
          </>
        ) : (
          <p>Manual accounts are temporarily unavailable.</p>
        )}
      </section>
      <section id="activity" className={styles.panel}>
        <h2>Transactions and categories</h2>
        {categories && transactions && accounts ? (
          <>
            <details>
              <summary>Create an income or expense category</summary>
              <FinanceForm operation="category">
                <Input label="Category name" name="name" />
                <Kind />
              </FinanceForm>
            </details>
            <details>
              <summary>Create a merchant rule</summary>
              <FinanceForm operation="rule">
                <Input label="Merchant" name="merchant" />
                <Categories categories={categories} />
                <Input
                  label="Effective from"
                  name="effective_from"
                  type="date"
                  value={today}
                />
                <Input
                  label="Priority"
                  name="priority"
                  type="number"
                  value="0"
                />
              </FinanceForm>
            </details>
            <details>
              <summary>Record a posted transaction</summary>
              <FinanceForm operation="activity">
                <Accounts accounts={accounts} />
                <Kind />
                <Input label="Merchant or description" name="merchant" />
                <Input
                  label="Date"
                  name="effective_date"
                  type="date"
                  value={today}
                />
                <Input label="Amount" name="amount" />
                <Categories categories={categories} optional />
              </FinanceForm>
            </details>
            {transactions.map((item) => (
              <details
                key={item.id}
                open={item.id === selected ? true : undefined}
              >
                <summary>
                  {item.effective_date} · {item.merchant ?? "Transaction"} ·{" "}
                  {money(item.amount, item.currency)} · {item.kind}
                </summary>
                {item.kind === "transfer" ? (
                  <p>Internal transfer</p>
                ) : (
                  <>
                    <FinanceForm operation="override" label="Set category">
                      <input type="hidden" name="id" value={item.id} />
                      <Categories
                        categories={categories.filter(
                          (category) => category.kind === item.kind,
                        )}
                        value={item.category_id ?? ""}
                        optional
                      />
                    </FinanceForm>
                    {item.id !== selected ? (
                      <Link
                        href={activityLink({
                          after: cursor,
                          transaction: item.id,
                        })}
                      >
                        Manage allocations
                      </Link>
                    ) : split ? (
                      <FinanceForm operation="split" label="Save allocations">
                        <input type="hidden" name="id" value={item.id} />
                        <RepeatingAmounts
                          label="Allocations"
                          choices={categories.filter(
                            (category) => category.kind === item.kind,
                          )}
                          initial={split.allocations.map((allocation) => ({
                            key: allocation.category_id,
                            amount: allocation.amount,
                          }))}
                        />
                        <label>
                          <input type="checkbox" name="clear" value="yes" />{" "}
                          Clear allocations
                        </label>
                      </FinanceForm>
                    ) : (
                      <p>Allocations are temporarily unavailable.</p>
                    )}
                  </>
                )}
              </details>
            ))}
            {cursor && <Link href={activityLink({})}>First page</Link>}
            {transactions.length === 50 && (
              <Link href={activityLink({ after: transactions[49].id })}>
                Next page
              </Link>
            )}
          </>
        ) : (
          <p>Transactions and categories are temporarily unavailable.</p>
        )}
      </section>
      <section id="payroll" className={styles.panel}>
        <h2>Payroll</h2>
        {payroll && accounts ? (
          <>
            <FinanceForm operation="payroll" label="Record expected payroll">
              <Accounts
                accounts={accounts.filter(
                  (account) => account.kind === "asset",
                )}
              />
              <Input
                label="Pay period starts"
                name="period_start"
                type="date"
              />
              <Input label="Pay period ends" name="period_end" type="date" />
              <Input label="Expected date" name="expected_on" type="date" />
              <Input label="Gross pay" name="gross" />
              <RepeatingAmounts label="Deductions" />
              <Input label="Net pay" name="net" />
            </FinanceForm>
            {payroll.map((item) => (
              <details key={item.id}>
                <summary>
                  {money(item.net, item.currency)} ·{" "}
                  {item.received_on
                    ? `Received ${item.received_on}`
                    : `Expected ${item.expected_on}`}
                </summary>
                <p>
                  {item.period_start} to {item.period_end} · Gross{" "}
                  {money(item.gross, item.currency)}
                </p>
                <ul>
                  {item.deductions.map((deduction, index) => (
                    <li key={index}>
                      {deduction.name} ·{" "}
                      {money(deduction.amount, item.currency)}
                    </li>
                  ))}
                </ul>
                {!item.received_on && (
                  <FinanceForm operation="receipt" label="Record receipt">
                    <input type="hidden" name="id" value={item.id} />
                    <Input
                      label="Received date"
                      name="received_on"
                      value={today}
                      type="date"
                    />
                  </FinanceForm>
                )}
              </details>
            ))}
          </>
        ) : (
          <p>Payroll is temporarily unavailable.</p>
        )}
      </section>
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
        <h3>Upcoming reviewed bills</h3>
        {dashboard &&
          (dashboard.upcoming_bills.length ? (
            <ul>
              {dashboard.upcoming_bills.map((item) => (
                <li key={`${item.account_id}-${item.merchant}`}>
                  {item.next_on} · {item.merchant} ·{" "}
                  {money(item.amount, item.currency)}
                </li>
              ))}
            </ul>
          ) : (
            <p>No reviewed bills due in the next 30 days.</p>
          ))}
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
      <section id="reports" className={styles.panel}>
        <h2>Financial reports</h2>
        <form action="/finance#reports" className={styles.form}>
          <Input label="Start date" name="start" type="date" value={start} />
          <Input
            label="End date (exclusive)"
            name="end"
            type="date"
            value={end}
          />
          <Currency value={currency} />
          <button type="submit">Run report</button>
        </form>
        {report ? (
          <>
            <p>
              Posted income {money(report.income, currency)} · Posted expenses{" "}
              {money(report.expenses, currency)}
            </p>
            <p>
              Opening net worth{" "}
              {money(report.opening_net_worth.net_worth, currency)} · Closing
              net worth {money(report.closing_net_worth.net_worth, currency)}
            </p>
            <a href={`/finance/export?${reportQuery}`} download>
              Download report CSV
            </a>
            <h3>Activity by category</h3>
            <ul>
              {report.categories.map((item) => (
                <li key={`${item.kind}-${item.currency}-${item.category_id}`}>
                  {item.category ?? "Uncategorized"} · {item.kind} ·{" "}
                  {money(item.amount, item.currency)} ·{" "}
                  {item.sources.join(", ")}
                  {item.currency !== currency && (
                    <> · Valued at {money(item.valued_amount, currency)}</>
                  )}
                  {item.quotes.map((quote) => (
                    <span key={quote.id}>
                      {" "}
                      · {quote.rate} {quote.quote_currency}/
                      {quote.base_currency} · {quote.source} ·{" "}
                      {quote.effective_at.slice(0, 10)}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>The report is unavailable. Check the date range and try again.</p>
        )}
      </section>
    </div>
  );
}
