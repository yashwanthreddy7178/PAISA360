import type { components } from "@paisa360/api-client";
import { EmptyState, ErrorState } from "@/components/feedback";
import { DateField, SelectField, TextField } from "@/components/fields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Page, PageHeader, Panel } from "@/components/page-layout";
import { readFinance } from "../../../lib/finance-api";
import { createGoal, recordContribution } from "./actions";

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
    <Page>
      <PageHeader
        title="Financial goals"
        description="Track contributions and target dates."
      />
      {error && (
        <Alert variant="destructive">
          <AlertDescription>
            Could not save. Check the amount and date, then try again.
          </AlertDescription>
        </Alert>
      )}
      {goals === null ? (
        <ErrorState
          title="Goals are unavailable"
          message="Reload the page to try again."
        />
      ) : (
        <>
          <Panel title="Create goal">
            <form
              action={createGoal}
              className="grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3"
            >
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
              <Button type="submit" className="self-end">
                Create goal
              </Button>
            </form>
          </Panel>
          <Panel title="Goal progress" className="items-stretch gap-4">
            {goals.length === 0 && (
              <EmptyState
                title="No goals yet"
                message="Create a goal above to track contributions toward it."
              />
            )}
            {goals.map((goal) => (
              <article
                key={goal.id}
                className="grid gap-1 border-t pt-4 text-sm first-of-type:border-t-0 first-of-type:pt-0"
              >
                <h3 className="text-base font-semibold">{goal.name}</h3>
                <p>
                  {goal.currency} {goal.contributed} contributed of{" "}
                  {goal.target_amount} ({goal.progress_percent}%).
                </p>
                {goal.target_on && (
                  <p className="text-muted-foreground">
                    Target date {goal.target_on}
                  </p>
                )}
                {goal.completed_on ? (
                  <p className="text-muted-foreground">
                    Completed on {goal.completed_on}.
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    {goal.projected_on
                      ? `Projected completion ${goal.projected_on}, assuming ${goal.currency} ${goal.monthly_assumption} each month.`
                      : "Projected completion unavailable."}
                  </p>
                )}
                <form
                  action={recordContribution.bind(null, goal.id)}
                  className="mt-2 grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3"
                >
                  <TextField
                    label="Contribution amount"
                    name="amount"
                    inputMode="decimal"
                    required
                  />
                  <DateField label="Contribution date" name="occurred_on" />
                  <Button type="submit" variant="outline" className="self-end">
                    Record contribution
                  </Button>
                </form>
                {goal.contributions.length > 0 && (
                  <ul className="mt-2 list-disc ps-5 text-muted-foreground">
                    {goal.contributions.map((row) => (
                      <li key={row.id}>
                        {row.occurred_on} · {goal.currency} {row.amount}
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </Panel>
        </>
      )}
    </Page>
  );
}
