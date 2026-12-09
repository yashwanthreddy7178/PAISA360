import Link from "next/link";
import { EmptyState, ErrorState } from "@/components/feedback";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Money } from "@/components/money";
import { todayUtc } from "../../accounts/account-view";
import { readFinance } from "../../../../lib/finance-api";
import {
  type Category,
  type Transaction,
  dayLabel,
  describe,
  signedAmount,
} from "../../transactions/transaction-view";
import {
  CURRENCIES,
  type Dashboard as DashboardData,
  type MonthlyActivity,
  barHeights,
  cashFlow,
  chartStart,
  countryTotals,
  incompleteAccounts,
  otherCurrencies,
  readCurrency,
  savings,
} from "./overview-view";
import "./dashboard.css";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const asOfFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});
const monthFormat = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export async function Dashboard({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const currency = readCurrency(await searchParams);
  const today = todayUtc();
  const [dashboard, recent, categories, history] = await Promise.all([
    readFinance<DashboardData>(`dashboard?currency=${currency}`),
    readFinance<Transaction[]>("transactions?limit=5"),
    readFinance<Category[]>("categories"),
    readFinance<MonthlyActivity[]>(
      `transactions/summary?start=${chartStart(today)}&end=${today}`,
    ),
  ]);

  const header = (
    <header className="dashboard-header">
      <div className="workspace-page-header">
        <h1 className="font-semibold">
          <span className="workspace-desktop-title">
            Your financial overview
          </span>
          <span className="workspace-mobile-title">Overview</span>
        </h1>
        <p>
          {monthFormat.format(new Date(`${today}T00:00:00Z`))} so far · Amounts
          in{" "}
          <span
            className="dashboard-currencies"
            role="group"
            aria-label="Reporting currency"
          >
            {CURRENCIES.map((option) => (
              <Link
                key={option}
                href={`?currency=${option}`}
                aria-current={option === currency ? "true" : undefined}
              >
                {option}
              </Link>
            ))}
          </span>
        </p>
      </div>
      <Button asChild variant="outline" className="dashboard-accounts-link">
        <Link href="/accounts">View accounts</Link>
      </Button>
    </header>
  );

  if (dashboard === null) {
    return (
      <div className="dashboard">
        {header}
        <ErrorState
          title="Your overview is unavailable"
          message="Reload the page to try again. Your data is unchanged."
        />
      </div>
    );
  }

  const { report, upcoming_bills: bills } = dashboard;
  const netWorth = report.closing_net_worth;
  const transactions = Array.isArray(recent) ? recent : [];
  if (netWorth.accounts.length === 0 && transactions.length === 0) {
    return (
      <div className="dashboard">
        {header}
        <EmptyState
          title="Nothing to show yet"
          message="Connect a bank or add a manual account, and your net worth, cash flow and payments appear here."
          action={
            <Button asChild>
              <Link href="/accounts/connect">Connect account</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const missing = incompleteAccounts(netWorth);
  const monthly = savings(report);
  const metrics = [
    {
      label: "Net worth",
      amount: netWorth.net_worth,
      detail: "Across US + India",
    },
    {
      label: "Total assets",
      amount: netWorth.assets,
      detail: `${currency} value`,
    },
    {
      label: "Total liabilities",
      amount: netWorth.liabilities,
      detail: `${currency} value`,
    },
    {
      label: "Savings this month",
      amount: monthly,
      detail: "Income minus spending",
    },
  ];
  const months = cashFlow(
    Array.isArray(history) ? history : [],
    currency,
    today,
  );
  const heights = barHeights(months.map(({ net }) => net));
  const excluded = otherCurrencies(
    Array.isArray(history) ? history : [],
    currency,
  );
  const names = new Map(
    netWorth.accounts.map(({ account_id, name }) => [account_id, name]),
  );
  const categoryNames = new Map(
    (Array.isArray(categories) ? categories : []).map(({ id, name }) => [
      id,
      name,
    ]),
  );

  return (
    <div className="dashboard">
      {header}

      <dl className="dashboard-metrics">
        {metrics.map(({ label, amount, detail }) => (
          <div key={label} className="dashboard-card dashboard-metric">
            <dt>{label}</dt>
            <dd>
              <Money amount={amount} currency={currency} />
            </dd>
            <dd>{detail}</dd>
          </div>
        ))}
      </dl>
      {!netWorth.complete && (
        <p className="dashboard-incomplete" role="status">
          Net worth is incomplete. Missing a balance, an exchange rate or an
          account type for: {missing.join(", ")}.{" "}
          <Link href="/accounts">Review accounts</Link>
        </p>
      )}

      <div className="dashboard-row">
        <section
          className="dashboard-card dashboard-cash-flow"
          aria-labelledby="cash-flow-heading"
        >
          <h2 id="cash-flow-heading">Cash flow</h2>
          <p>Monthly net cash flow · {currency} accounts</p>
          <div className="dashboard-chart" aria-hidden="true">
            {months.map(({ month, short, net }, index) => (
              <div key={month} className="dashboard-chart-column">
                <div
                  className={
                    net.startsWith("-")
                      ? "dashboard-chart-bar dashboard-chart-negative"
                      : "dashboard-chart-bar"
                  }
                  style={{ height: `${heights[index]}%` }}
                />
                <span>{short.slice(0, 1)}</span>
              </div>
            ))}
          </div>
          {excluded.length > 0 && (
            <p>
              {excluded.join(" and ")} activity isn&apos;t included. Switch the
              currency to see it.
            </p>
          )}
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button variant="link" className="h-auto px-0">
                View monthly cash flow values
              </Button>
            </CollapsibleTrigger>
            {/* Kept in the page while closed, so its values are in the HTML. */}
            <CollapsibleContent
              forceMount
              className="dashboard-cashflow-values data-[state=closed]:hidden"
            >
              <table>
                <caption className="sr-only">
                  Monthly net cash flow of {currency} accounts
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Month</th>
                    <th scope="col">Net cash flow</th>
                  </tr>
                </thead>
                <tbody>
                  {months.map(({ month, label, net }) => (
                    <tr key={month}>
                      <th scope="row">{label}</th>
                      <td>
                        <Money amount={net} currency={currency} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CollapsibleContent>
          </Collapsible>
        </section>

        <section
          className="dashboard-card dashboard-country"
          aria-labelledby="country-heading"
        >
          <h2 id="country-heading">Accounts by country</h2>
          <dl>
            {countryTotals(netWorth.accounts).map(
              ({ country, currency: own, total, uncounted }) => (
                <div key={country}>
                  <dt>{country}</dt>
                  <dd>
                    <Money amount={total} currency={own} />
                  </dd>
                  {uncounted > 0 && (
                    <dd className="dashboard-uncounted">
                      {uncounted} {uncounted === 1 ? "account" : "accounts"}{" "}
                      without a balance or type
                    </dd>
                  )}
                </div>
              ),
            )}
          </dl>
          <p>Balances shown in original currency, assets minus liabilities.</p>
          <p>
            As of{" "}
            <time dateTime={netWorth.as_of}>
              {asOfFormat.format(new Date(`${netWorth.as_of}T00:00:00Z`))}
            </time>
          </p>
        </section>
      </div>

      <div className="dashboard-row dashboard-row-lower">
        <section
          className="dashboard-card dashboard-activity"
          aria-labelledby="activity-heading"
        >
          <h2 id="activity-heading">Recent transactions</h2>
          {recent === null ? (
            <p role="status">Recent transactions are unavailable.</p>
          ) : transactions.length === 0 ? (
            <p>No transactions yet.</p>
          ) : (
            <ul>
              {transactions.map((transaction) => {
                const entry = describe(transaction, names, categoryNames);
                return (
                  <li key={transaction.id}>
                    <div>
                      <strong>{entry.title}</strong>
                      <p>
                        {entry.category} ·{" "}
                        <time dateTime={transaction.effective_date}>
                          {dayLabel(transaction.effective_date)}
                        </time>
                      </p>
                    </div>
                    <strong>
                      {entry.positive && "+"}
                      <Money
                        amount={signedAmount(transaction)}
                        currency={transaction.currency}
                      />
                    </strong>
                  </li>
                );
              })}
            </ul>
          )}
          <Link href="/transactions">View all transactions</Link>
        </section>
        <section
          className="dashboard-card dashboard-payments"
          aria-labelledby="payments-heading"
        >
          <h2 id="payments-heading">Upcoming payments</h2>
          {bills.length > 0 ? (
            <dl>
              {bills.map((bill) => (
                <div
                  key={`${bill.account_id}:${bill.merchant}:${bill.next_on}`}
                >
                  <dt>
                    <time dateTime={bill.next_on}>
                      {dayLabel(bill.next_on)}
                    </time>{" "}
                    · {bill.merchant}
                  </dt>
                  <dd>
                    <Money amount={bill.amount} currency={bill.currency} />
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p>No recurring payments due in the next 30 days.</p>
          )}
          <Link href="/bills">View payment calendar</Link>
        </section>
      </div>
    </div>
  );
}
