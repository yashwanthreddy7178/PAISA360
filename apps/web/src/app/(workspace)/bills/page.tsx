import type { components } from "@paisa360/api-client";
import { ErrorState } from "../../../components/ui/feedback";
import { readAccounts } from "../accounts/account-data";
import { readFinance } from "../../../lib/finance-api";
import { createBill, markBillPaid, setBillReminders } from "./actions";
import styles from "./bills.module.css";
import { BillSuggestions } from "./suggestions";

export const metadata = { title: "Bills | Paisa360" };
type Bills = components["schemas"]["BillDashboard"];

export default async function BillsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; error?: string }>;
}) {
  const [bills, suggestions, accounts, { status, error }] = await Promise.all([
    readFinance<Bills>("bills"),
    readFinance<components["schemas"]["Suggestion"][]>(
      "recurring-expenses/suggestions",
    ),
    readAccounts({ includeArchived: true }),
    searchParams,
  ]);
  const schedules = new Map(bills?.schedules.map((bill) => [bill.id, bill]));
  const occurrences = bills?.occurrences.filter(
    (item) => !status || item.status === status,
  );
  return (
    <div className={styles.screen}>
      <header>
        <h1>Bills and subscriptions</h1>
        <p>Upcoming obligations and in-app reminders.</p>
      </header>
      {error && (
        <p role="alert">
          Could not save the bill change. Check the details and try again.
        </p>
      )}
      {bills === null ? (
        <ErrorState
          title="Bills are unavailable"
          message="Reload the page to try again."
        />
      ) : (
        <>
          <section className={styles.panel}>
            <h2>Add a bill</h2>
            <form action={createBill} className={styles.form}>
              <label>
                Bill name
                <input name="name" required maxLength={200} />
              </label>
              <label>
                Amount
                <input name="amount" inputMode="decimal" required />
              </label>
              <label>
                Currency
                <select name="currency">
                  <option>USD</option>
                  <option>INR</option>
                </select>
              </label>
              <label>
                First due date
                <input name="first_due_on" type="date" required />
              </label>
              <label>
                Repeats
                <select name="recurrence">
                  <option value="once">Once</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </label>
              <label>
                Time zone
                <input
                  name="time_zone"
                  placeholder="America/Phoenix"
                  required
                  maxLength={128}
                />
              </label>
              <label>
                Reminder days before due date
                <input
                  name="reminder_days"
                  type="number"
                  min={0}
                  max={30}
                  defaultValue={3}
                  required
                />
              </label>
              <label>
                <input
                  name="reminders_enabled"
                  type="checkbox"
                  defaultChecked
                />{" "}
                Enable in-app reminders
              </label>
              <button type="submit">Add bill</button>
            </form>
          </section>
          <BillSuggestions
            suggestions={Array.isArray(suggestions) ? suggestions : null}
            accountNames={Object.fromEntries(
              (accounts ?? []).map(({ id, name }) => [id, name]),
            )}
          />
          <section className={styles.panel}>
            <h2>Cash-flow impact</h2>
            <dl>
              {(
                [
                  ["Due within 30 days", bills.upcoming_by_currency],
                  ["Overdue", bills.overdue_by_currency],
                ] as const
              ).map(([label, amounts]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    {Object.entries(amounts ?? {})
                      .map(([currency, amount]) => `${currency} ${amount}`)
                      .join(" · ") || "None"}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <section className={styles.panel}>
            <h2>Payment calendar</h2>
            <form method="get" className={styles.form}>
              <label>
                Status
                <select name="status" defaultValue={status ?? ""}>
                  <option value="">All</option>
                  <option value="upcoming">Upcoming</option>
                  <option value="due">Due today</option>
                  <option value="overdue">Overdue</option>
                  <option value="paid">Paid</option>
                </select>
              </label>
              <button type="submit">Filter bills</button>
            </form>
            {occurrences?.length === 0 && <p>No bills match this view.</p>}
            <ul className={styles.list}>
              {occurrences?.map((item) => {
                const bill = schedules.get(item.bill_id);
                if (!bill) return null;
                return (
                  <li key={`${item.bill_id}/${item.due_on}`}>
                    <p>
                      <strong>{bill.name}</strong> · {item.due_on} ·{" "}
                      {bill.currency} {bill.amount} ·{" "}
                      {item.status === "due" ? "due today" : item.status}
                    </p>
                    {item.reminder_active && (
                      <p>
                        Reminder active since {item.reminder_on} (
                        {bill.time_zone}).
                      </p>
                    )}
                    {!item.reminder_active &&
                      item.reminder_on &&
                      item.status !== "paid" && (
                        <p>
                          Reminder scheduled for {item.reminder_on} (
                          {bill.time_zone}).
                        </p>
                      )}
                    {item.status !== "paid" && (
                      <form
                        action={markBillPaid.bind(null, bill.id, item.due_on)}
                      >
                        <button type="submit">Record as paid</button>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
          <section className={styles.panel}>
            <h2>Notification preferences</h2>
            {bills.schedules.length === 0 && (
              <p>Add a bill to set its reminder preference.</p>
            )}
            {bills.schedules.map((bill) => (
              <form
                key={bill.id}
                action={setBillReminders.bind(
                  null,
                  bill.id,
                  !bill.reminders_enabled,
                )}
                className={styles.form}
              >
                <span>
                  {bill.name} · Reminders{" "}
                  {bill.reminders_enabled ? "enabled" : "disabled"}
                </span>
                <button type="submit">
                  {bill.reminders_enabled
                    ? "Disable reminders"
                    : "Enable reminders"}
                </button>
              </form>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
