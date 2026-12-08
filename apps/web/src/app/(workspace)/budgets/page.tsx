import type { components } from "@paisa360/api-client";
import { EmptyState, ErrorState } from "../../../components/ui/feedback";
import { Money } from "../../../components/ui/money";
import { compareDecimal } from "../../../lib/decimal";
import { monthLabel, readMonth, todayUtc } from "../../../lib/months";
import { FeatureHeader } from "../_shell/feature-screen";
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
import styles from "./budgets.module.css";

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
      <div className={`feature-screen ${styles.screen}`}>
        <FeatureHeader
          title="Monthly budgets"
          description="Plan spending and compare actuals"
        >
          <NewBudgetButton id="new-budget">New budget</NewBudgetButton>
        </FeatureHeader>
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
              <dl
                key={total.currency}
                className="feature-metrics"
                aria-label={`${label} budget in ${total.currency}`}
              >
                <div className="feature-card">
                  <dt>Planned</dt>
                  <dd>
                    <Money amount={total.planned} currency={total.currency} />
                  </dd>
                  <dd>
                    {compareDecimal(total.carried, "0") === 0 ? (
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
                    )}
                  </dd>
                </div>
                <div className="feature-card">
                  <dt>Spent</dt>
                  <dd>
                    <Money amount={total.spent} currency={total.currency} />
                  </dd>
                  <dd>Posted expenses</dd>
                </div>
                <div className="feature-card">
                  <dt>Remaining</dt>
                  <dd>
                    <Money amount={total.remaining} currency={total.currency} />
                  </dd>
                  <dd>
                    {compareDecimal(total.remaining, "0") < 0
                      ? "Over budget"
                      : "Still available"}
                  </dd>
                </div>
              </dl>
            ))}

            <section className="feature-card feature-panel">
              <h2>Category allocations</h2>
              <ul className="feature-progress">
                {budgets.map((budget) => {
                  const progress = categoryProgress(budget);
                  return (
                    <li key={`${budget.category_id}:${budget.currency}`}>
                      <div>
                        <span>{budget.category}</span>
                        <span className="feature-detail">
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
                        </span>
                      </div>
                      <progress
                        max={100}
                        value={barValue(progress.used)}
                        aria-label={`${budget.category}: ${progress.used ?? "0"}% used`}
                      />
                      <EditBudgetButton budget={budget} />
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="feature-card feature-panel">
              <h2>Upcoming budget review</h2>
              {needsReview(budgets).length > 0 ? (
                <ul className="feature-rows">
                  {needsReview(budgets).map(
                    ({ budget, status, used, over }) => (
                      <li key={`${budget.category_id}:${budget.currency}`}>
                        <div>
                          <h3>{budget.category}</h3>
                          <p>
                            {status === "over"
                              ? "Over budget"
                              : "Close to the limit"}
                          </p>
                        </div>
                        <strong>
                          {over ? (
                            <Money amount={over} currency={budget.currency} />
                          ) : (
                            `${used}%`
                          )}
                        </strong>
                      </li>
                    ),
                  )}
                </ul>
              ) : (
                <p>Every category is within 80% of its budget.</p>
              )}
            </section>
          </>
        )}
      </div>
    </BudgetEditor>
  );
}
