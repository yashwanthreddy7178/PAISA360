"use client";

import { useSyncExternalStore } from "react";
import { EmptyState } from "../../../components/ui/feedback";
import { Money } from "../../../components/ui/money";
import {
  accounts,
  categories,
  filterTransactions,
  months,
  readFilters,
  summaryByMonth,
} from "./transaction-fixture";

const filterEvent = "paisa360:transaction-filter";
const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function subscribe(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener(filterEvent, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(filterEvent, listener);
  };
}

function getSearch() {
  return window.location.search;
}

function getServerSearch() {
  return "";
}

function setFilter(key: keyof ReturnType<typeof readFilters>, value: string) {
  const url = new URL(window.location.href);
  if (!value || (key === "month" && value === months[0].id)) {
    url.searchParams.delete(key);
  } else {
    url.searchParams.set(key, value);
  }
  window.history.replaceState(null, "", url);
  window.dispatchEvent(new Event(filterEvent));
}

export function TransactionActivity() {
  const search = useSyncExternalStore(subscribe, getSearch, getServerSearch);
  const filters = readFilters(search);
  const entries = filterTransactions(filters);
  const totals = summaryByMonth[filters.month];
  const monthLabel = months.find(({ id }) => id === filters.month)?.label;
  const summary = [
    { label: "Income", amount: totals.income, detail: monthLabel },
    {
      label: "Expenses",
      amount: totals.expenses,
      detail: "Posted transactions",
    },
    {
      label: "Transfers",
      amount: totals.transfers,
      detail: "Excluded from spending",
    },
  ];

  return (
    <>
      <dl className="transactions-metrics" aria-label={`${monthLabel} totals`}>
        {summary.map(({ label, amount, detail }) => (
          <div key={label} className="transactions-card">
            <dt>{label}</dt>
            <dd>
              <Money amount={amount} currency="USD" showCurrencyCode={false} />
            </dd>
            <dd>{detail}</dd>
          </div>
        ))}
      </dl>

      <div
        className="transactions-filters"
        role="group"
        aria-label="Filter transactions"
      >
        <select
          aria-label="Account"
          value={filters.account}
          onChange={(event) => setFilter("account", event.target.value)}
        >
          <option value="">All accounts</option>
          {accounts.map((account) => (
            <option key={account}>{account}</option>
          ))}
        </select>
        <select
          aria-label="Month"
          value={filters.month}
          onChange={(event) => setFilter("month", event.target.value)}
        >
          {months.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label="Category"
          value={filters.category}
          onChange={(event) => setFilter("category", event.target.value)}
        >
          <option value="">All categories</option>
          {categories.map((category) => (
            <option key={category}>{category}</option>
          ))}
        </select>
        <input
          type="search"
          aria-label="Search transactions"
          placeholder="Search transactions"
          value={filters.q}
          onChange={(event) => setFilter("q", event.target.value)}
        />
      </div>

      <section
        className="transactions-card transactions-activity"
        aria-labelledby="transaction-activity-heading"
      >
        <h2 id="transaction-activity-heading">Transaction activity</h2>
        <p className="sr-only" role="status">
          {entries.length}{" "}
          {entries.length === 1 ? "transaction" : "transactions"}
        </p>
        {entries.length > 0 ? (
          <ul>
            {entries.map((entry) => {
              const isTransfer = "destination" in entry;
              return (
                <li key={entry.id}>
                  <div>
                    <h3>{entry.name}</h3>
                    <p>
                      {entry.category} ·{" "}
                      <time dateTime={entry.date}>
                        {dateFormat.format(new Date(entry.date))}
                      </time>
                      {!isTransfer && ` · ${entry.account}`}
                    </p>
                  </div>
                  <strong>
                    {entry.category === "Income" && "+"}
                    <Money
                      amount={entry.amount}
                      currency="USD"
                      showCurrencyCode={false}
                    />
                  </strong>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            title="No transactions found"
            message="Try a different filter or search term."
          />
        )}
      </section>
    </>
  );
}
