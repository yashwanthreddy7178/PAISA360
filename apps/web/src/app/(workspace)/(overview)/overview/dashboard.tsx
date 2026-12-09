import Link from "next/link";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState } from "@/components/feedback";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Money } from "@/components/money";
import {
  Metric,
  Metrics,
  Page,
  PageHeader,
  Panel,
} from "@/components/page-layout";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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

// Small grey text, and a link under a card's content.
const muted = "text-xs text-muted-foreground";
const link = "text-[13px] font-semibold text-primary hover:underline";
// The compact cells of the cash flow values.
const cell = "h-auto px-0 py-1";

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
    <PageHeader
      title={
        <>
          <span className="max-md:hidden">Your financial overview</span>
          <span className="hidden max-md:inline">Overview</span>
        </>
      }
      description={
        <>
          {monthFormat.format(new Date(`${today}T00:00:00Z`))} so far · Amounts
          in{" "}
          <span
            className="inline-flex gap-1.5 *:font-semibold *:text-primary *:aria-[current=true]:text-foreground *:aria-[current=true]:underline"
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
        </>
      }
    >
      <Button asChild variant="outline" className="max-md:hidden">
        <Link href="/accounts">View accounts</Link>
      </Button>
    </PageHeader>
  );

  if (dashboard === null) {
    return (
      <Page>
        {header}
        <ErrorState
          title="Your overview is unavailable"
          message="Reload the page to try again. Your data is unchanged."
        />
      </Page>
    );
  }

  const { report, upcoming_bills: bills } = dashboard;
  const netWorth = report.closing_net_worth;
  const transactions = Array.isArray(recent) ? recent : [];
  if (netWorth.accounts.length === 0 && transactions.length === 0) {
    return (
      <Page>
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
      </Page>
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
    <Page>
      {header}

      <Metrics className="max-w-260 grid-cols-4 max-[1100px]:grid-cols-2 max-md:grid-cols-2 max-md:gap-3">
        {metrics.map(({ label, amount, detail }, index) => (
          <Metric
            key={label}
            label={label}
            value={<Money amount={amount} currency={currency} />}
            detail={detail}
            // On a phone, net worth leads in a dark card, and savings spans the row.
            className={
              index === 0
                ? "max-md:col-span-full max-md:rounded-[20px] max-md:bg-brand-deep max-md:text-primary-foreground max-md:[--card-spacing:--spacing(5)]"
                : index === metrics.length - 1
                  ? "max-md:col-span-full"
                  : undefined
            }
            valueClassName={
              index === 0
                ? "max-md:text-[34px] max-md:text-primary-foreground"
                : undefined
            }
          />
        ))}
      </Metrics>
      {!netWorth.complete && (
        <p className="text-sm font-semibold text-destructive" role="status">
          Net worth is incomplete. Missing a balance, an exchange rate or an
          account type for: {missing.join(", ")}.{" "}
          <Link href="/accounts">Review accounts</Link>
        </p>
      )}

      <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start gap-4 max-[1100px]:grid-cols-1">
        <Panel title="Cash flow" titleId="cash-flow-heading">
          <p className={muted}>Monthly net cash flow · {currency} accounts</p>
          <div
            data-slot="cash-flow-chart"
            className="my-1 grid h-[174px] grid-cols-[repeat(12,minmax(0,24px))] gap-[clamp(4px,1vw,12px)] max-md:h-30"
            aria-hidden="true"
          >
            {months.map(({ month, short, net }, index) => (
              <div
                key={month}
                className="grid grid-rows-[minmax(0,1fr)_auto] items-end gap-1 text-center text-[9px] text-muted-foreground"
              >
                {/* The current month in brand green. Other months are mint, or green on
                    a phone, and red when spending was higher than income. */}
                <div
                  className={cn(
                    "rounded-sm",
                    index === months.length - 1
                      ? "bg-primary"
                      : net.startsWith("-")
                        ? "bg-destructive/30"
                        : "bg-accent max-md:bg-primary",
                  )}
                  style={{ height: `${heights[index]}%` }}
                />
                <span>{short.slice(0, 1)}</span>
              </div>
            ))}
          </div>
          {excluded.length > 0 && (
            <p className={muted}>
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
              className="mt-2 data-[state=closed]:hidden"
            >
              <Table className="text-[13px]">
                <TableCaption className="sr-only">
                  Monthly net cash flow of {currency} accounts
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col" className={cell}>
                      Month
                    </TableHead>
                    <TableHead scope="col" className={cn(cell, "text-end")}>
                      Net cash flow
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {months.map(({ month, label, net }) => (
                    <TableRow key={month}>
                      <TableHead
                        scope="row"
                        className={cn(cell, "font-normal")}
                      >
                        {label}
                      </TableHead>
                      <TableCell className={cn(cell, "text-end")}>
                        <Money amount={net} currency={currency} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CollapsibleContent>
          </Collapsible>
        </Panel>

        <Panel title="Accounts by country" titleId="country-heading">
          <dl className="grid w-full gap-3 [&>div+div]:border-t [&>div+div]:pt-2">
            {countryTotals(netWorth.accounts).map(
              ({ country, currency: own, total, uncounted }) => (
                <div key={country}>
                  <dt className={muted}>{country}</dt>
                  <dd className="mt-1 text-xl font-semibold">
                    <Money amount={total} currency={own} />
                  </dd>
                  {uncounted > 0 && (
                    <dd className={cn(muted, "mt-0.5")}>
                      {uncounted} {uncounted === 1 ? "account" : "accounts"}{" "}
                      without a balance or type
                    </dd>
                  )}
                </div>
              ),
            )}
          </dl>
          <p className={muted}>
            Balances shown in original currency, assets minus liabilities.
          </p>
          <p className={muted}>
            As of{" "}
            <time dateTime={netWorth.as_of}>
              {asOfFormat.format(new Date(`${netWorth.as_of}T00:00:00Z`))}
            </time>
          </p>
        </Panel>
      </div>

      <div className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] items-start gap-4 max-[1100px]:grid-cols-1">
        <Panel title="Recent transactions" titleId="activity-heading">
          {recent === null ? (
            <p className={muted} role="status">
              Recent transactions are unavailable.
            </p>
          ) : transactions.length === 0 ? (
            <p className={muted}>No transactions yet.</p>
          ) : (
            <ul className="w-full">
              {transactions.map((transaction) => {
                const entry = describe(transaction, names, categoryNames);
                return (
                  <li
                    key={transaction.id}
                    className="flex min-h-17.5 items-center justify-between gap-3 text-sm max-md:min-h-20"
                  >
                    <div>
                      <strong>{entry.title}</strong>
                      <p className={muted}>
                        {entry.category} ·{" "}
                        <time dateTime={transaction.effective_date}>
                          {dayLabel(transaction.effective_date)}
                        </time>
                      </p>
                    </div>
                    <strong className="shrink-0 text-end">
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
          <Link href="/transactions" className={link}>
            View all transactions
          </Link>
        </Panel>
        <Panel title="Upcoming payments" titleId="payments-heading">
          {bills.length > 0 ? (
            <dl className="grid w-full gap-3">
              {bills.map((bill) => (
                <div
                  key={`${bill.account_id}:${bill.merchant}:${bill.next_on}`}
                >
                  <dt className={muted}>
                    <time dateTime={bill.next_on}>
                      {dayLabel(bill.next_on)}
                    </time>{" "}
                    · {bill.merchant}
                  </dt>
                  <dd className="font-semibold">
                    <Money amount={bill.amount} currency={bill.currency} />
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className={muted}>
              No recurring payments due in the next 30 days.
            </p>
          )}
          <Link href="/bills" className={link}>
            View payment calendar
          </Link>
        </Panel>
      </div>
    </Page>
  );
}
