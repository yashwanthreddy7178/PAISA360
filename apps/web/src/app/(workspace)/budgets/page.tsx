import type { components } from "@paisa360/api-client";
import { EmptyState, ErrorState } from "@/components/feedback";
import { Money } from "@/components/money";
import { compareDecimal } from "../../../lib/decimal";
import { monthLabel, readMonth, todayUtc } from "../../../lib/months";
import {
  Metric,
  Metrics,
  Page,
  PageHeader,
  Panel,
  ProgressRow,
  ProgressRows,
  Row,
  Rows,
} from "@/components/page-layout";
import { readFinance } from "../../../lib/finance-api";
import { MonthNav } from "../_shell/month-nav";
import {
  BudgetEditor,
  EditBudgetButton,
  EditorNotice,
  NewBudgetButton,
} from "./budget-editor";
import {
  type BudgetActual,
  barValue,
  budgetTotals,
  categoryProgress,
  needsReview,
} from "./budget-view";

export const metadata = { title: "Budgets | Paisa360" };

export default async function BudgetsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const month = readMonth((await searchParams).month, todayUtc().slice(0, 7));
  const label = monthLabel(month);
  const [budgets, categories] = await Promise.all([
    readFinance<BudgetActual[]>(`budgets?month=${month}-01`),
    readFinance<components["schemas"]["CategoryView"][]>("categories"),
  ]);
  // Budgets are set for spending categories only, as the API requires.
  const expenseCategories = Array.isArray(categories)
    ? categories
        .filter(({ kind }) => kind === "expense")
        .map(({ id, name }) => ({ id, name }))
    : null;

  return (
    <BudgetEditor
      categories={expenseCategories}
      month={month}
      monthName={label}
    >
      <Page>
        <PageHeader
          title="Monthly budgets"
          description="Plan spending and compare actuals"
        >
          <NewBudgetButton id="new-budget">New budget</NewBudgetButton>
        </PageHeader>
        <MonthNav month={month} link={(other) => `/budgets?month=${other}`} />
        <EditorNotice />

        {!Array.isArray(budgets) ? (
          <ErrorState
            title="Budgets are unavailable"
            message="Reload the page to try again."
          />
        ) : budgets.length === 0 ? (
          <EmptyState
            title={`No budgets for ${label}`}
            message="Set a monthly amount for a spending category to compare it with what you spend."
            action={<NewBudgetButton>Set a budget</NewBudgetButton>}
          />
        ) : (
          <>
            {budgetTotals(budgets).map((total) => (
              <Metrics
                key={total.currency}
                aria-label={`${label} budget in ${total.currency}`}
              >
                <Metric
                  label="Planned"
                  value={
                    <Money amount={total.planned} currency={total.currency} />
                  }
                  detail={
                    compareDecimal(total.carried, "0") === 0 ? (
                      label
                    ) : (
                      <>
                        Plus{" "}
                        <Money
                          amount={total.carried}
                          currency={total.currency}
                        />{" "}
                        carried over
                      </>
                    )
                  }
                />
                <Metric
                  label="Spent"
                  value={
                    <Money amount={total.spent} currency={total.currency} />
                  }
                  detail="Posted expenses"
                />
                <Metric
                  label="Remaining"
                  value={
                    <Money amount={total.remaining} currency={total.currency} />
                  }
                  detail={
                    compareDecimal(total.remaining, "0") < 0
                      ? "Over budget"
                      : "Still available"
                  }
                />
              </Metrics>
            ))}

            <Panel title="Category allocations">
              <ProgressRows>
                {budgets.map((budget) => {
                  const progress = categoryProgress(budget);
                  return (
                    <ProgressRow
                      key={`${budget.category_id}:${budget.currency}`}
                      label={budget.category}
                      percent={barValue(progress.used)}
                      barLabel={`${budget.category}: ${progress.used ?? "0"}% used`}
                      detail={
                        <>
                          <Money
                            amount={budget.actual}
                            currency={budget.currency}
                          />{" "}
                          of{" "}
                          <Money
                            amount={progress.available}
                            currency={budget.currency}
                          />
                          {progress.over && (
                            <>
                              {" "}
                              · over by{" "}
                              <Money
                                amount={progress.over}
                                currency={budget.currency}
                              />
                            </>
                          )}
                        </>
                      }
                    >
                      <EditBudgetButton budget={budget} />
                    </ProgressRow>
                  );
                })}
              </ProgressRows>
            </Panel>

            <Panel title="Upcoming budget review">
              {needsReview(budgets).length > 0 ? (
                <Rows>
                  {needsReview(budgets).map(
                    ({ budget, status, used, over }) => (
                      <Row
                        key={`${budget.category_id}:${budget.currency}`}
                        title={budget.category}
                        detail={
                          status === "over"
                            ? "Over budget"
                            : "Close to the limit"
                        }
                        value={
                          over ? (
                            <Money amount={over} currency={budget.currency} />
                          ) : (
                            `${used}%`
                          )
                        }
                      />
                    ),
                  )}
                </Rows>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Every category is within 80% of its budget.
                </p>
              )}
            </Panel>
          </>
        )}
      </Page>
    </BudgetEditor>
  );
}
