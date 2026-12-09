import Link from "next/link";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState } from "@/components/feedback";
import { Money } from "@/components/money";
import { Metric, Metrics, Panel } from "@/components/page-layout";
import { RowActions } from "./transaction-editor";
import {
  type Filters,
  type MonthlyActivity,
  type Transaction,
  PAGE_SIZE,
  dayLabel,
  describe,
  monthLabel,
  pageLink,
  signedAmount,
} from "./transaction-view";

export function TransactionActivity({
  filters,
  transactions,
  summary,
  accounts,
  categories,
}: {
  filters: Filters;
  transactions: Transaction[] | null;
  summary: MonthlyActivity[] | null;
  accounts: Map<string, string>;
  categories: Map<string, string>;
}) {
  const label = monthLabel(filters.month);
  if (transactions === null) {
    return (
      <ErrorState
        title="Transactions are unavailable"
        message="Reload the page to try again."
        action={
          filters.after && (
            <Button asChild variant="outline">
              <Link href={pageLink(filters)}>Back to newest</Link>
            </Button>
          )
        }
      />
    );
  }
  const totals = (summary ?? []).filter(({ month }) => month === filters.month);

  return (
    <>
      {totals.length > 0 ? (
        totals.map((row) => (
          <Metrics
            key={row.currency}
            aria-label={`${label} totals in ${row.currency}`}
            className="max-md:grid-cols-2"
          >
            <Metric
              label="Income"
              value={
                <Money
                  amount={row.income}
                  currency={row.currency}
                  showCurrencyCode={totals.length > 1}
                />
              }
              detail={label}
            />
            <Metric
              label="Spending"
              value={
                <Money
                  amount={row.expenses}
                  currency={row.currency}
                  showCurrencyCode={totals.length > 1}
                />
              }
              detail="Posted transactions"
            />
            <Metric
              label="Transactions"
              value={row.transactions}
              detail="Transfers excluded"
              className="max-md:col-span-full"
            />
          </Metrics>
        ))
      ) : (
        <p className="text-sm text-muted-foreground" role="status">
          {summary === null
            ? "Monthly totals are unavailable right now."
            : `No income or spending in ${label}.`}
        </p>
      )}

      <Panel
        title="Transaction activity"
        titleId="transaction-activity-heading"
        className="items-stretch"
      >
        <p className="sr-only" role="status">
          {transactions.length}{" "}
          {transactions.length === 1 ? "transaction" : "transactions"} shown
        </p>
        {transactions.length > 0 ? (
          <ul>
            {transactions.map((transaction) => {
              const entry = describe(transaction, accounts, categories);
              return (
                <li
                  key={transaction.id}
                  className="grid min-h-19 grid-cols-[minmax(0,1fr)_auto_44px] items-center gap-3 text-sm"
                >
                  <div>
                    <h3 className="font-medium">{entry.title}</h3>
                    <p className="text-muted-foreground">
                      {entry.category} ·{" "}
                      <time dateTime={transaction.effective_date}>
                        {dayLabel(transaction.effective_date)}
                      </time>{" "}
                      · {entry.account}
                    </p>
                  </div>
                  <strong className="text-end">
                    {entry.positive && "+"}
                    <Money
                      amount={signedAmount(transaction)}
                      currency={transaction.currency}
                      showCurrencyCode={false}
                    />
                  </strong>
                  <RowActions transaction={transaction} />
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            title="No transactions found"
            message={`Nothing matches these filters in ${label}. Try another month or filter.`}
          />
        )}
        {(filters.after || transactions.length === PAGE_SIZE) && (
          <nav
            className="mt-1 flex flex-wrap justify-end gap-2"
            aria-label="Transaction pages"
          >
            {filters.after && (
              <Button asChild variant="outline">
                <Link href={pageLink(filters)}>Back to newest</Link>
              </Button>
            )}
            {transactions.length === PAGE_SIZE && (
              <Button asChild variant="outline">
                <Link href={pageLink(filters, transactions[PAGE_SIZE - 1].id)}>
                  Next page
                </Link>
              </Button>
            )}
          </nav>
        )}
      </Panel>
    </>
  );
}
