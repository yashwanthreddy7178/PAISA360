"use client";

import { useState } from "react";
import styles from "./bills.module.css";
import { EmptyState } from "../../../components/ui/feedback";

const payments = [
  {
    name: "Credit card minimum",
    date: "Dec 01",
    account: "Credit card",
    currency: "USD",
    amount: "$125",
    status: "upcoming",
    recurring: true,
  },
  {
    name: "Education loan EMI",
    date: "Dec 05",
    account: "Education loan",
    currency: "INR",
    amount: "₹18,000",
    status: "upcoming",
    recurring: true,
  },
  {
    name: "Internet",
    date: "Dec 08",
    account: "Checking",
    currency: "USD",
    amount: "$60",
    status: "upcoming",
    recurring: true,
  },
  {
    name: "Electric utility",
    date: "Dec 12",
    account: "Checking",
    currency: "USD",
    amount: "$96",
    status: "upcoming",
    recurring: false,
  },
  {
    name: "Internet",
    date: "Nov 08",
    account: "Checking",
    currency: "USD",
    amount: "$60",
    status: "paid",
    recurring: true,
  },
] as const;
const tabs = ["Upcoming", "Recurring", "Paid"] as const;
const accounts = [...new Set(payments.map((payment) => payment.account))];

export function BillCalendar() {
  const [filter, setFilter] = useState<(typeof tabs)[number]>("Upcoming");
  const [account, setAccount] = useState("");
  const visible = payments.filter((payment) => {
    const matchesStatus =
      filter === "Recurring"
        ? payment.recurring && payment.status === "upcoming"
        : payment.status === filter.toLowerCase();
    return matchesStatus && (!account || account === payment.account);
  });

  return (
    <>
      <div
        className={`feature-chips ${styles.filters}`}
        role="group"
        aria-label="Filter bills"
      >
        {tabs.map((tab) => (
          <button
            type="button"
            key={tab}
            aria-pressed={filter === tab}
            onClick={() => setFilter(tab)}
          >
            {tab}
          </button>
        ))}
        <select
          aria-label="Bill account"
          value={account}
          onChange={(event) => setAccount(event.target.value)}
        >
          <option value="">All accounts</option>
          {accounts.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </div>
      <section
        className="feature-card feature-panel"
        aria-labelledby="payment-calendar"
      >
        <h2 id="payment-calendar">Payment calendar</h2>
        {visible.length ? (
          <ul className="feature-rows">
            {visible.map(({ name, date, currency, amount }) => (
              <li key={`${name}-${date}`}>
                <div>
                  <h3>{name}</h3>
                  <p>
                    {date} · {currency}
                  </p>
                </div>
                <strong>{amount}</strong>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            title="No matching bills"
            message="Try a different account or status."
          />
        )}
      </section>
    </>
  );
}
