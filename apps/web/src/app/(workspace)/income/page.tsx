import { EmptyState, ErrorState } from "../../../components/ui/feedback";
import { Money } from "../../../components/ui/money";
import { monthLabel, todayUtc } from "../../../lib/months";
import { readAccounts } from "../accounts/account-data";
import { FeatureHeader } from "../_shell/feature-screen";
import { readFinance } from "../../../lib/finance-api";
import { dayLabel } from "../transactions/transaction-view";
import {
  AddPayButton,
  EditorNotice,
  IncomeEditor,
  ReceiptButton,
} from "./income-editor";
import {
  type Payroll,
  deductions,
  incomeTotals,
  payStatus,
} from "./income-view";
import styles from "./income.module.css";

export const metadata = { title: "Income | Paisa360" };

const statusLabels = {
  received: "Received",
  overdue: "Overdue, expected",
  expected: "Expected",
} as const;

export default async function IncomePage() {
  const today = todayUtc();
  const [payroll, accounts] = await Promise.all([
    readFinance<Payroll[]>("payroll"),
    readAccounts(),
  ]);
  // Pay goes into an active manual asset account, as the API requires.
  const depositAccounts = (accounts ?? [])
    .filter(
      ({ source, kind, archived_on }) =>
        source === "manual" && kind === "asset" && !archived_on,
    )
    .map(({ id, name, currency }) => ({ id, name, currency }));

  return (
    <IncomeEditor accounts={depositAccounts} today={today}>
      <div className={`feature-screen ${styles.screen}`}>
        <FeatureHeader
          title="Income and payroll"
          description="Track expected and received payments"
        >
          <AddPayButton id="add-pay" />
        </FeatureHeader>
        <EditorNotice />

        {!Array.isArray(payroll) ? (
          <ErrorState
            title="Income is unavailable"
            message="Reload the page to try again."
          />
        ) : payroll.length === 0 ? (
          <EmptyState
            title="No payroll yet"
            message="Add a pay period with its gross pay, deductions and expected date to track it here."
            action={<AddPayButton />}
          />
        ) : (
          <>
            {incomeTotals(payroll, today).map((total) => (
              <dl
                key={total.currency}
                className="feature-metrics"
                aria-label={`Income in ${total.currency}`}
              >
                <div className="feature-card">
                  <dt>Received</dt>
                  <dd>
                    <Money amount={total.received} currency={total.currency} />
                  </dd>
                  <dd>Net pay, {monthLabel(today.slice(0, 7))}</dd>
                </div>
                <div className="feature-card">
                  <dt>Expected</dt>
                  <dd>
                    <Money
                      amount={total.next?.net ?? null}
                      currency={total.currency}
                    />
                  </dd>
                  <dd>
                    {total.next
                      ? `Next paycheck, ${dayLabel(total.next.expected_on)}`
                      : "No paycheck scheduled"}
                  </dd>
                </div>
                <div className="feature-card">
                  <dt>Pending</dt>
                  <dd>
                    <Money amount={total.pending} currency={total.currency} />
                  </dd>
                  <dd>Not yet received</dd>
                </div>
              </dl>
            ))}

            <section className="feature-card feature-panel">
              <h2>Payroll activity</h2>
              <ul className="feature-rows">
                {payroll.map((entry) => {
                  const status = payStatus(entry, today);
                  return (
                    <li key={entry.id}>
                      <div>
                        <h3>
                          Pay period {dayLabel(entry.period_start)} –{" "}
                          {dayLabel(entry.period_end)}
                        </h3>
                        <p>
                          {statusLabels[status]} ·{" "}
                          {dayLabel(entry.received_on ?? entry.expected_on)} ·
                          Gross{" "}
                          <Money
                            amount={entry.gross}
                            currency={entry.currency}
                          />
                          , deductions{" "}
                          <Money
                            amount={deductions(entry)}
                            currency={entry.currency}
                          />
                        </p>
                        {status !== "received" && (
                          <ReceiptButton
                            entry={entry}
                            label={`Record receipt for the pay period ${dayLabel(entry.period_start)} to ${dayLabel(entry.period_end)}`}
                          />
                        )}
                      </div>
                      <strong>
                        <Money amount={entry.net} currency={entry.currency} />
                      </strong>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="feature-card feature-panel">
              <h2>Payroll assumptions</h2>
              <p>
                Amounts are net pay after deductions. Gross pay and each
                deduction are kept with the pay period.
              </p>
              <p>
                Expected pay isn&apos;t counted as income until it is received.
              </p>
            </section>
          </>
        )}
      </div>
    </IncomeEditor>
  );
}
