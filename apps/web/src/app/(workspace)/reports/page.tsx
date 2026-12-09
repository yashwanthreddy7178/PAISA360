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
import {
  Metric,
  Metrics,
  Page,
  PageHeader,
  Panel,
  ProgressRow,
  ProgressRows,
  Row,
  Rows,
} from "@/components/page-layout";
import { readFinance } from "../../../lib/finance-api";
import { MonthNav } from "../_shell/month-nav";
import {
  type Report,
  isEmpty,
  netCashFlow,
  savingsRate,
  spendingByCategory,
} from "./report-view";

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
    <Page>
      <PageHeader
        title="Reports and analytics"
        description="Review financial trends and export results"
      >
        <Button asChild>
          <a href={exportHref} download>
            Export CSV
          </a>
        </Button>
      </PageHeader>
      <div
        className="flex flex-wrap items-center gap-3 text-sm"
        role="group"
        aria-label="Report period and currency"
      >
        <MonthNav month={month} link={link} />
        <span
          role="group"
          aria-label="Report currency"
          className="flex flex-wrap items-center gap-3"
        >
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
    </Page>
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
      <Metrics aria-label={`${label} report summary`}>
        <Metric
          label="Net cash flow"
          value={
            <>
              {net !== null && compareDecimal(net, "0") > 0 && "+"}
              <Money amount={net} currency={report.currency} />
            </>
          }
          detail={`Income minus spending, ${label}`}
        />
        <Metric
          label="Savings rate"
          value={rate === null ? "Unavailable" : `${rate}%`}
          detail="Share of income kept"
        />
        <Metric
          label="Net worth"
          value={
            <Money amount={closing.net_worth} currency={report.currency} />
          }
          detail={
            <>
              As of{" "}
              <time dateTime={closing.as_of}>
                {asOfFormat.format(new Date(`${closing.as_of}T00:00:00Z`))}
              </time>
            </>
          }
        />
      </Metrics>
      {(net === null || !closing.complete) && (
        <p className="text-sm font-semibold text-destructive" role="status">
          {net === null &&
            `Some activity has no exchange rate to ${report.currency}, so totals are unavailable. `}
          {!closing.complete &&
            `Net worth is incomplete. Missing a balance, an exchange rate or an account type for: ${missing.join(", ")}.`}
        </p>
      )}

      <Panel title="Spending by category">
        {categories.length > 0 ? (
          <ProgressRows>
            {categories.map(({ name, amount, share }) => (
              <ProgressRow
                key={name}
                label={name}
                detail={
                  <>
                    <Money amount={amount} currency={report.currency} />
                    {share !== null && ` · ${share}%`}
                  </>
                }
                percent={share === null ? 0 : Math.min(100, Number(share))}
                barLabel={`${name}: ${share ?? "unknown"}% of spending`}
              />
            ))}
          </ProgressRows>
        ) : (
          <p className="text-sm text-muted-foreground">
            No spending in {label}.
          </p>
        )}
      </Panel>

      <Panel title="Available reports">
        <Rows>
          <Row
            title={`Financial report, ${label}`}
            detail="Cash flow, spending by category, net worth and balances"
            action={
              <Button asChild variant="link" className="h-auto px-0">
                <a href={exportHref} download>
                  CSV
                </a>
              </Button>
            }
          />
        </Rows>
      </Panel>
    </>
  );
}
