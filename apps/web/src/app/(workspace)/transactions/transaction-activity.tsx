import Link from "next/link";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState } from "@/components/feedback";
import { Money } from "@/components/money";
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
          <dl
            key={row.currency}
            className="transactions-metrics"
            aria-label={`${label} totals in ${row.currency}`}
          >
            <div className="transactions-card">
              <dt>Income</dt>
              <dd>
                <Money
                  amount={row.income}
                  currency={row.currency}
                  showCurrencyCode={totals.length > 1}
                />
              </dd>
              <dd>{label}</dd>
            </div>
            <div className="transactions-card">
              <dt>Spending</dt>
              <dd>
                <Money
                  amount={row.expenses}
                  currency={row.currency}
                  showCurrencyCode={totals.length > 1}
                />
              </dd>
              <dd>Posted transactions</dd>
            </div>
            <div className="transactions-card">
              <dt>Transactions</dt>
              <dd>{row.transactions}</dd>
              <dd>Transfers excluded</dd>
            </div>
          </dl>
        ))
      ) : (
        <p className="transactions-note" role="status">
          {summary === null
            ? "Monthly totals are unavailable right now."
            : `No income or spending in ${label}.`}
        </p>
      )}

      <section
        className="transactions-card transactions-activity"
        aria-labelledby="transaction-activity-heading"
      >
        <h2 id="transaction-activity-heading">Transaction activity</h2>
        <p className="sr-only" role="status">
          {transactions.length}{" "}
          {transactions.length === 1 ? "transaction" : "transactions"} shown
        </p>
        {transactions.length > 0 ? (
          <ul>
            {transactions.map((transaction) => {
              const entry = describe(transaction, accounts, categories);
              return (
                <li key={transaction.id}>
                  <div>
                    <h3>{entry.title}</h3>
                    <p>
                      {entry.category} ·{" "}
                      <time dateTime={transaction.effective_date}>
                        {dayLabel(transaction.effective_date)}
                      </time>{" "}
                      · {entry.account}
                    </p>
                  </div>
                  <strong>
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
          <nav className="transactions-paging" aria-label="Transaction pages">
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
      </section>
    </>
  );
}
