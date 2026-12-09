import Link from "next/link";
import { EmptyState, ErrorState } from "@/components/feedback";
import { Button } from "@/components/ui/button";
import { Money } from "@/components/money";
import { compareDecimal } from "../../../lib/decimal";
import {
  monthLabel,
  monthRange,
  readMonth,
  todayUtc,
} from "../../../lib/months";
import {
  CURRENCIES,
  incompleteAccounts,
  readCurrency,
} from "../(overview)/overview/overview-view";
import { FeatureHeader } from "../_shell/feature-screen";
import { readFinance } from "../../../lib/finance-api";
import { MonthNav } from "../_shell/month-nav";
import {
  type Report,
  isEmpty,
  netCashFlow,
  savingsRate,
  spendingByCategory,
} from "./report-view";
import styles from "./reports.module.css";

export const metadata = { title: "Reports | Paisa360" };

const asOfFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const month = readMonth(params.month, todayUtc().slice(0, 7));
  const currency = readCurrency(params);
  const label = monthLabel(month);
  const period = new URLSearchParams({ ...monthRange(month), currency });
  const exportHref = `/reports/export?${period}`;
  const report = await readFinance<Report>(`reports/financial?${period}`);
  const link = (other: string, otherCurrency = currency) =>
    `/reports?${new URLSearchParams({ month: other, currency: otherCurrency })}`;

  return (
    <div className={`feature-screen ${styles.screen}`}>
      <FeatureHeader
        title="Reports and analytics"
        description="Review financial trends and export results"
      >
        <Button asChild>
          <a href={exportHref} download>
            Export CSV
          </a>
        </Button>
      </FeatureHeader>
      <div
        className="feature-chips"
        role="group"
        aria-label="Report period and currency"
      >
        <MonthNav month={month} link={link} />
        <span role="group" aria-label="Report currency" className="month-nav">
          {CURRENCIES.map((option) => (
            <Button
              key={option}
              asChild
              size="sm"
              variant={option === currency ? "secondary" : "ghost"}
            >
              <Link
                href={link(month, option)}
                aria-current={option === currency ? "true" : undefined}
              >
                {option}
              </Link>
            </Button>
          ))}
        </span>
      </div>

      {report === null ? (
        <ErrorState
          title="Reports are unavailable"
          message="Reload the page to try again."
        />
      ) : isEmpty(report) ? (
        <EmptyState
          title={`Nothing to report for ${label}`}
          message="Reports appear once you have accounts and transactions."
        />
      ) : (
        <ReportBody report={report} label={label} exportHref={exportHref} />
      )}
    </div>
  );
}

function ReportBody({
  report,
  label,
  exportHref,
}: {
  report: Report;
  label: string;
  exportHref: string;
}) {
  const net = netCashFlow(report);
  const rate = savingsRate(report);
  const closing = report.closing_net_worth;
  const missing = incompleteAccounts(closing);
  const categories = spendingByCategory(report);

  return (
    <>
      <dl className="feature-metrics" aria-label={`${label} report summary`}>
        <div className="feature-card">
          <dt>Net cash flow</dt>
          <dd>
            {net !== null && compareDecimal(net, "0") > 0 && "+"}
            <Money amount={net} currency={report.currency} />
          </dd>
          <dd>Income minus spending, {label}</dd>
        </div>
        <div className="feature-card">
          <dt>Savings rate</dt>
          <dd>{rate === null ? "Unavailable" : `${rate}%`}</dd>
          <dd>Share of income kept</dd>
        </div>
        <div className="feature-card">
          <dt>Net worth</dt>
          <dd>
            <Money amount={closing.net_worth} currency={report.currency} />
          </dd>
          <dd>
            As of{" "}
            <time dateTime={closing.as_of}>
              {asOfFormat.format(new Date(`${closing.as_of}T00:00:00Z`))}
            </time>
          </dd>
        </div>
      </dl>
      {(net === null || !closing.complete) && (
        <p className={styles.incomplete} role="status">
          {net === null &&
            `Some activity has no exchange rate to ${report.currency}, so totals are unavailable. `}
          {!closing.complete &&
            `Net worth is incomplete. Missing a balance, an exchange rate or an account type for: ${missing.join(", ")}.`}
        </p>
      )}

      <section className="feature-card feature-panel">
        <h2>Spending by category</h2>
        {categories.length > 0 ? (
          <ul className="feature-progress">
            {categories.map(({ name, amount, share }) => (
              <li key={name}>
                <div>
                  <span>{name}</span>
                  <span className="feature-detail">
                    <Money amount={amount} currency={report.currency} />
                    {share !== null && ` · ${share}%`}
                  </span>
                </div>
                <progress
                  max={100}
                  value={share === null ? 0 : Math.min(100, Number(share))}
                  aria-label={`${name}: ${share ?? "unknown"}% of spending`}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p>No spending in {label}.</p>
        )}
      </section>

      <section className="feature-card feature-panel">
        <h2>Available reports</h2>
        <ul className="feature-rows">
          <li>
            <div>
              <h3>Financial report, {label}</h3>
              <p>Cash flow, spending by category, net worth and balances</p>
            </div>
            <a href={exportHref} download>
              CSV
            </a>
          </li>
        </ul>
      </section>
    </>
  );
}
