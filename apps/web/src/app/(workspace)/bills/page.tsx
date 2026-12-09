import type { components } from "@paisa360/api-client";
import { ErrorState } from "@/components/feedback";
import { DateField, SelectField, TextField } from "@/components/fields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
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
        <Alert variant="destructive">
          <AlertDescription>
            Could not save the bill change. Check the details and try again.
          </AlertDescription>
        </Alert>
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
              <TextField
                label="Bill name"
                name="name"
                required
                maxLength={200}
              />
              <TextField
                label="Amount"
                name="amount"
                inputMode="decimal"
                required
              />
              <SelectField label="Currency" name="currency">
                <option>USD</option>
                <option>INR</option>
              </SelectField>
              <DateField label="First due date" name="first_due_on" />
              <SelectField label="Repeats" name="recurrence">
                <option value="once">Once</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </SelectField>
              <TextField
                label="Time zone"
                name="time_zone"
                placeholder="America/Phoenix"
                required
                maxLength={128}
              />
              <TextField
                label="Reminder days before due date"
                name="reminder_days"
                type="number"
                min={0}
                max={30}
                defaultValue={3}
                required
              />
              <Field orientation="horizontal">
                <Checkbox
                  id="bill-reminders-enabled"
                  name="reminders_enabled"
                  defaultChecked
                />
                <FieldLabel htmlFor="bill-reminders-enabled">
                  Enable in-app reminders
                </FieldLabel>
              </Field>
              <Button type="submit">Add bill</Button>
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
              <SelectField
                label="Status"
                name="status"
                defaultValue={status ?? ""}
              >
                <option value="">All</option>
                <option value="upcoming">Upcoming</option>
                <option value="due">Due today</option>
                <option value="overdue">Overdue</option>
                <option value="paid">Paid</option>
              </SelectField>
              <Button type="submit" variant="outline">
                Filter bills
              </Button>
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
                        <Button type="submit" variant="outline">
                          Record as paid
                        </Button>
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
                <Button type="submit" variant="outline">
                  {bill.reminders_enabled
                    ? "Disable reminders"
                    : "Enable reminders"}
                </Button>
              </form>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
