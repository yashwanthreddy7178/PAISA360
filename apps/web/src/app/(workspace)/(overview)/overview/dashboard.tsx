import Link from "next/link";
import { Money } from "../../../../components/ui/money";
import "./dashboard.css";

const metrics = [
  { label: "Net worth", amount: "12350.00", detail: "Across US + India" },
  { label: "Total assets", amount: "24850.00", detail: "USD equivalent" },
  { label: "Total liabilities", amount: "12500.00", detail: "USD equivalent" },
  { label: "Monthly savings", amount: "840.00", detail: "November" },
];

const cashFlow = [
  ["Jan", 550],
  ["Feb", 800],
  ["Mar", 680],
  ["Apr", 970],
  ["May", 790],
  ["Jun", 1150],
  ["Jul", 910],
  ["Aug", 1250],
  ["Sep", 1050],
  ["Oct", 1410],
  ["Nov", 1210],
  ["Dec", 1590],
] as const;
const chartMax = Math.max(...cashFlow.map(([, amount]) => amount));

const activity = [
  {
    merchant: "Grocery store",
    detail: "Groceries · Nov 28",
    amount: "-82.40",
    currency: "USD",
  },
  {
    merchant: "Payroll deposit",
    detail: "Income · Nov 27",
    amount: "2450.00",
    currency: "USD",
  },
  {
    merchant: "Electric utility",
    detail: "Bills · Nov 26",
    amount: "-96.00",
    currency: "USD",
  },
  {
    merchant: "Education loan",
    detail: "Transfer · Nov 25",
    amount: "-18000.00",
    currency: "INR",
  },
] as const;

const countries = [
  { name: "United States", amount: "21400.00", currency: "USD" },
  { name: "India", amount: "292500.00", currency: "INR" },
  { name: "Additional account balance", amount: null, currency: "USD" },
] as const;

const payments = [
  {
    label: "Dec 01 · Credit card",
    amount: "125.00",
    currency: "USD",
    detail: "minimum",
  },
  {
    label: "Dec 05 · Education loan",
    amount: "18000.00",
    currency: "INR",
    detail: "EMI",
  },
] as const;

export function Dashboard() {
  return (
    <div className="dashboard">
      <header className="dashboard-header">
        <div className="workspace-page-header">
          <h1 className="font-semibold">
            <span className="workspace-desktop-title">
              Your financial overview
            </span>
            <span className="workspace-mobile-title">Overview</span>
          </h1>
          <p>
            November 2026 preview ·{" "}
            <Link href="/finance#balances">Open live overview</Link>
          </p>
        </div>
        <Link href="/accounts" className="ui-button dashboard-accounts-link">
          View accounts
        </Link>
      </header>

      <dl className="dashboard-metrics">
        {metrics.map(({ label, amount, detail }) => (
          <div key={label} className="dashboard-card dashboard-metric">
            <dt>{label}</dt>
            <dd>
              <Money amount={amount} currency="USD" />
            </dd>
            <dd>{detail}</dd>
          </div>
        ))}
      </dl>

      <div className="dashboard-row">
        <section
          className="dashboard-card dashboard-cash-flow"
          aria-labelledby="cash-flow-heading"
        >
          <h2 id="cash-flow-heading">Cash flow</h2>
          <p>Monthly net cash flow · USD</p>
          <div className="dashboard-chart" aria-hidden="true">
            {cashFlow.map(([month, amount], index) => (
              <div key={month} className="dashboard-chart-column">
                <div
                  className="dashboard-chart-bar"
                  style={{ height: `${(amount / chartMax) * 100}%` }}
                />
                <span>{index + 1}</span>
              </div>
            ))}
          </div>
          <details>
            <summary>View monthly cash flow values</summary>
            <table>
              <caption className="sr-only">
                Monthly net cash flow in US dollars
              </caption>
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  <th scope="col">Net cash flow</th>
                </tr>
              </thead>
              <tbody>
                {cashFlow.map(([month, amount]) => (
                  <tr key={month}>
                    <th scope="row">{month}</th>
                    <td>
                      <Money amount={String(amount)} currency="USD" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </section>

        <section
          className="dashboard-card dashboard-country"
          aria-labelledby="country-heading"
        >
          <h2 id="country-heading">Accounts by country</h2>
          <dl>
            {countries.map(({ name, amount, currency }) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>
                  <Money amount={amount} currency={currency} />
                </dd>
              </div>
            ))}
          </dl>
          <p>Balances shown in original currency.</p>
          <p>
            As of <time dateTime="2026-11-28">Nov 28, 2026</time>
          </p>
        </section>
      </div>

      <div className="dashboard-row dashboard-row-lower">
        <section
          className="dashboard-card dashboard-activity"
          aria-labelledby="activity-heading"
        >
          <h2 id="activity-heading">Recent transactions</h2>
          <ul>
            {activity.map(({ merchant, detail, amount, currency }) => (
              <li key={merchant}>
                <div>
                  <strong>{merchant}</strong>
                  <p>{detail}</p>
                </div>
                <strong>
                  <Money amount={amount} currency={currency} />
                </strong>
              </li>
            ))}
          </ul>
        </section>
        <section
          className="dashboard-card dashboard-payments"
          aria-labelledby="payments-heading"
        >
          <h2 id="payments-heading">Upcoming payments</h2>
          <dl>
            {payments.map(({ label, amount, currency, detail }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <Money amount={amount} currency={currency} /> {detail}
                </dd>
              </div>
            ))}
          </dl>
          <Link href="/bills">View payment calendar</Link>
        </section>
      </div>
    </div>
  );
}
