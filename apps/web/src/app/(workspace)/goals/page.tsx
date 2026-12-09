import type { components } from "@paisa360/api-client";
import { EmptyState, ErrorState } from "@/components/feedback";
import { DateField, SelectField, TextField } from "@/components/fields";
import { Button } from "@/components/ui/button";
import { readFinance } from "../../../lib/finance-api";
import { createGoal, recordContribution } from "./actions";
import styles from "./goals.module.css";

export const metadata = { title: "Goals | Paisa360" };
type Goal = components["schemas"]["GoalView"];

export default async function GoalsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [goals, { error }] = await Promise.all([
    readFinance<Goal[]>("goals"),
    searchParams,
  ]);
  return (
    <div className={styles.screen}>
      <header>
        <h1>Financial goals</h1>
        <p>Track contributions and target dates.</p>
      </header>
      {error && (
        <p role="alert">
          Could not save. Check the amount and date, then try again.
        </p>
      )}
      {goals === null ? (
        <ErrorState
          title="Goals are unavailable"
          message="Reload the page to try again."
        />
      ) : (
        <>
          <section className={styles.panel}>
            <h2>Create goal</h2>
            <form action={createGoal} className={styles.form}>
              <TextField label="Name" name="name" required maxLength={200} />
              <SelectField label="Goal type" name="kind">
                <option value="custom">Custom</option>
                <option value="emergency_fund">Emergency fund</option>
                <option value="debt_free">Debt-free</option>
              </SelectField>
              <SelectField label="Currency" name="currency">
                <option>USD</option>
                <option>INR</option>
              </SelectField>
              <TextField
                label="Target amount"
                name="target_amount"
                inputMode="decimal"
                required
              />
              <DateField label="Target date" name="target_on" />
              <TextField
                label="Assumed monthly contribution"
                name="monthly_assumption"
                inputMode="decimal"
              />
              <Button type="submit">Create goal</Button>
            </form>
          </section>
          <section className={styles.panel}>
            <h2>Goal progress</h2>
            {goals.length === 0 && (
              <EmptyState
                title="No goals yet"
                message="Create a goal above to track contributions toward it."
              />
            )}
            {goals.map((goal) => (
              <article key={goal.id}>
                <h3>{goal.name}</h3>
                <p>
                  {goal.currency} {goal.contributed} contributed of{" "}
                  {goal.target_amount} ({goal.progress_percent}%).
                </p>
                {goal.target_on && <p>Target date {goal.target_on}</p>}
                {goal.completed_on ? (
                  <p>Completed on {goal.completed_on}.</p>
                ) : (
                  <p>
                    {goal.projected_on
                      ? `Projected completion ${goal.projected_on}, assuming ${goal.currency} ${goal.monthly_assumption} each month.`
                      : "Projected completion unavailable."}
                  </p>
                )}
                <form
                  action={recordContribution.bind(null, goal.id)}
                  className={styles.form}
                >
                  <TextField
                    label="Contribution amount"
                    name="amount"
                    inputMode="decimal"
                    required
                  />
                  <DateField label="Contribution date" name="occurred_on" />
                  <Button type="submit" variant="outline">
                    Record contribution
                  </Button>
                </form>
                {goal.contributions.length > 0 && (
                  <ul>
                    {goal.contributions.map((row) => (
                      <li key={row.id}>
                        {row.occurred_on} · {goal.currency} {row.amount}
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
