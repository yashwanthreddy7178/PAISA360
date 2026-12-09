import { EmptyState, ErrorState } from "@/components/feedback";
import { Money } from "@/components/money";
import { monthLabel, todayUtc } from "../../../lib/months";
import { readAccounts } from "../accounts/account-data";
import {
  Metric,
  Metrics,
  Page,
  PageHeader,
  Panel,
  Row,
  Rows,
} from "@/components/page-layout";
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
      <Page>
        <PageHeader
          title="Income and payroll"
          description="Track expected and received payments"
        >
          <AddPayButton id="add-pay" />
        </PageHeader>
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
              <Metrics
                key={total.currency}
                aria-label={`Income in ${total.currency}`}
              >
                <Metric
                  label="Received"
                  value={
                    <Money amount={total.received} currency={total.currency} />
                  }
                  detail={`Net pay, ${monthLabel(today.slice(0, 7))}`}
                />
                <Metric
                  label="Expected"
                  value={
                    <Money
                      amount={total.next?.net ?? null}
                      currency={total.currency}
                    />
                  }
                  detail={
                    total.next
                      ? `Next paycheck, ${dayLabel(total.next.expected_on)}`
                      : "No paycheck scheduled"
                  }
                />
                <Metric
                  label="Pending"
                  value={
                    <Money amount={total.pending} currency={total.currency} />
                  }
                  detail="Not yet received"
                />
              </Metrics>
            ))}

            <Panel title="Payroll activity">
              <Rows>
                {payroll.map((entry) => {
                  const status = payStatus(entry, today);
                  return (
                    <Row
                      key={entry.id}
                      title={`Pay period ${dayLabel(entry.period_start)} – ${dayLabel(entry.period_end)}`}
                      detail={
                        <>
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
                        </>
                      }
                      value={
                        <Money amount={entry.net} currency={entry.currency} />
                      }
                    >
                      {status !== "received" && (
                        <ReceiptButton
                          entry={entry}
                          label={`Record receipt for the pay period ${dayLabel(entry.period_start)} to ${dayLabel(entry.period_end)}`}
                        />
                      )}
                    </Row>
                  );
                })}
              </Rows>
            </Panel>

            <Panel title="Payroll assumptions">
              <p className="text-sm text-muted-foreground">
                Amounts are net pay after deductions. Gross pay and each
                deduction are kept with the pay period.
              </p>
              <p className="text-sm text-muted-foreground">
                Expected pay isn&apos;t counted as income until it is received.
              </p>
            </Panel>
          </>
        )}
      </Page>
    </IncomeEditor>
  );
}
