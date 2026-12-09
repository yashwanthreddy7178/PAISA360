import type { components } from "@paisa360/api-client";
import { ErrorState } from "@/components/feedback";
import { DateField, SelectField, TextField } from "@/components/fields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Page, PageHeader, Panel } from "@/components/page-layout";
import { readAccounts } from "../accounts/account-data";
import { readFinance } from "../../../lib/finance-api";
import { createBill, markBillPaid, setBillReminders } from "./actions";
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
    <Page>
      <PageHeader
        title="Bills and subscriptions"
        description="Upcoming obligations and in-app reminders."
      />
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
          <Panel title="Add a bill">
            <form
              action={createBill}
              className="grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3"
            >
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
              <Button type="submit" className="self-end">
                Add bill
              </Button>
            </form>
          </Panel>
          <BillSuggestions
            suggestions={Array.isArray(suggestions) ? suggestions : null}
            accountNames={Object.fromEntries(
              (accounts ?? []).map(({ id, name }) => [id, name]),
            )}
          />
          <Panel title="Cash-flow impact">
            <dl className="grid w-full gap-3 sm:grid-cols-2">
              {(
                [
                  ["Due within 30 days", bills.upcoming_by_currency],
                  ["Overdue", bills.overdue_by_currency],
                ] as const
              ).map(([label, amounts]) => (
                <div key={label}>
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="font-semibold">
                    {Object.entries(amounts ?? {})
                      .map(([currency, amount]) => `${currency} ${amount}`)
                      .join(" · ") || "None"}
                  </dd>
                </div>
              ))}
            </dl>
          </Panel>
          <Panel title="Payment calendar">
            <form
              method="get"
              className="grid w-full max-w-md grid-cols-[minmax(0,1fr)_auto] items-end gap-3"
            >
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
            {occurrences?.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No bills match this view.
              </p>
            )}
            <ul className="grid w-full gap-3">
              {occurrences?.map((item) => {
                const bill = schedules.get(item.bill_id);
                if (!bill) return null;
                return (
                  <li
                    key={`${item.bill_id}/${item.due_on}`}
                    className="grid justify-items-start gap-1 border-b pb-3 text-sm"
                  >
                    <p>
                      <strong>{bill.name}</strong> · {item.due_on} ·{" "}
                      {bill.currency} {bill.amount} ·{" "}
                      {item.status === "due" ? "due today" : item.status}
                    </p>
                    {item.reminder_active && (
                      <p className="text-muted-foreground">
                        Reminder active since {item.reminder_on} (
                        {bill.time_zone}).
                      </p>
                    )}
                    {!item.reminder_active &&
                      item.reminder_on &&
                      item.status !== "paid" && (
                        <p className="text-muted-foreground">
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
          </Panel>
          <Panel title="Notification preferences" className="items-stretch">
            {bills.schedules.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Add a bill to set its reminder preference.
              </p>
            )}
            {bills.schedules.map((bill) => (
              <form
                key={bill.id}
                action={setBillReminders.bind(
                  null,
                  bill.id,
                  !bill.reminders_enabled,
                )}
                className="flex flex-wrap items-center justify-between gap-3 text-sm"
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
          </Panel>
        </>
      )}
    </Page>
  );
}
