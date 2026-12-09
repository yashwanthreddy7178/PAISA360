"use client";

import type { components } from "@paisa360/api-client";
import {
  Fragment,
  useRef,
  useState,
  useTransition,
  type SubmitEvent,
} from "react";
import { Button } from "@/components/ui/button";
import { DateField, SelectField, TextField } from "@/components/fields";
import { DataTable } from "@/components/data-table";
import { Failure } from "@/components/editing";
import { Panel } from "@/components/page-layout";
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { forecastDebt } from "./actions";
import type { ForecastPrefill } from "./debt-view";

type Result = components["schemas"]["ScenarioResult"];
type Debt = components["schemas"]["DebtInput"];
type Forecast = components["schemas"]["Forecast"];
type Installment = Forecast["projection"]["installments"][number];

// A bordered group of fields, as many columns across as fit.
const fieldGrid =
  "grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] items-start gap-3 rounded-xl border p-4";
const muted = "text-sm text-muted-foreground";

function DebtFields({
  id,
  prefills,
  remove,
}: {
  id: number;
  prefills: ForecastPrefill[];
  remove?: () => void;
}) {
  const [chosen, setChosen] = useState<ForecastPrefill>();
  return (
    <FieldSet className={fieldGrid}>
      <FieldLegend>Debt {id}</FieldLegend>
      {prefills.length > 0 && (
        <div className="col-span-full">
          <SelectField
            label="Fill in from a stored debt"
            value={chosen?.id ?? ""}
            onChange={(id) =>
              setChosen(prefills.find((prefill) => prefill.id === id))
            }
          >
            <option value="">Enter the details yourself</option>
            {prefills.map((prefill) => (
              <option key={prefill.id} value={prefill.id}>
                {prefill.name} ({prefill.currency})
              </option>
            ))}
          </SelectField>
        </div>
      )}
      {/* A new key remounts the fields, so they take the chosen debt's values. */}
      <Fragment key={chosen?.id ?? "blank"}>
        <DebtDetails id={id} prefill={chosen} />
      </Fragment>
      {remove && (
        <Button
          variant="outline"
          onClick={remove}
          aria-label={`Remove debt ${id}`}
        >
          Remove debt
        </Button>
      )}
    </FieldSet>
  );
}

function DebtDetails({
  id,
  prefill,
}: {
  id: number;
  prefill?: ForecastPrefill;
}) {
  return (
    <>
      <TextField
        label="Name"
        name={`${id}-name`}
        maxLength={120}
        defaultValue={prefill?.name}
        required
      />
      <SelectField
        label="Contractual currency"
        name={`${id}-currency`}
        defaultValue={prefill?.currency ?? "USD"}
      >
        <option>USD</option>
        <option>INR</option>
      </SelectField>
      <TextField
        label="Original principal"
        name={`${id}-principal`}
        inputMode="decimal"
        defaultValue={prefill?.originalPrincipal}
        required
      />
      <TextField
        label="Lender balance"
        name={`${id}-balance`}
        inputMode="decimal"
        defaultValue={prefill?.lenderBalance}
        required
      />
      <DateField
        label="Balance date"
        name={`${id}-balance-date`}
        defaultValue={prefill?.balanceDate}
      />
      <DateField label="Next due date" name={`${id}-due-date`} />
      <TextField
        label="Minimum payment"
        name={`${id}-minimum`}
        inputMode="decimal"
        defaultValue={prefill?.minimumPayment}
      />
      <TextField
        label="Fixed installment (EMI)"
        name={`${id}-emi`}
        inputMode="decimal"
      />
      <TextField
        label="Fee per installment"
        name={`${id}-fee`}
        inputMode="decimal"
        defaultValue="0"
      />
      <SelectField label="Accrual basis" name={`${id}-basis`}>
        <option value="monthly">Monthly</option>
        <option value="daily_simple">Daily simple</option>
      </SelectField>
      <Field className="col-span-full">
        <FieldLabel htmlFor={`debt-rates-${id}`}>APR history</FieldLabel>
        <FieldDescription id={`debt-rate-help-${id}`}>
          Enter one effective date and annual rate per line, for example
          2026-01-01 0.12 for 12%. Leave blank if APR is unavailable.
        </FieldDescription>
        <Textarea
          id={`debt-rates-${id}`}
          name={`${id}-rates`}
          aria-describedby={`debt-rate-help-${id}`}
          defaultValue={prefill?.rates}
          rows={3}
        />
      </Field>
    </>
  );
}

function toDebt(id: number, form: FormData): Debt {
  const field = (key: string) => String(form.get(`${id}-${key}`) ?? "").trim();
  return {
    name: field("name"),
    currency: field("currency") === "INR" ? "INR" : "USD",
    original_principal: field("principal"),
    lender_balance: field("balance"),
    balance_as_of: field("balance-date"),
    first_due_on: field("due-date"),
    accrual_basis:
      field("basis") === "daily_simple" ? "daily_simple" : "monthly",
    minimum_payment: field("minimum") || null,
    emi: field("emi") || null,
    installment_fee: field("fee") || "0",
    rates: field("rates")
      .split("\n")
      .flatMap((line) => {
        if (!line.trim()) return [];
        const [effective_from = "", annual_rate = "", ...extra] = line
          .trim()
          .split(/\s+/);
        return [
          { effective_from, annual_rate: extra.length ? "" : annual_rate },
        ];
      }),
  };
}

export function DebtForecast({ prefills }: { prefills: ForecastPrefill[] }) {
  const [ids, setIds] = useState([1]);
  const nextId = useRef(2);
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (key: string) => String(form.get(key) ?? "").trim();
    setError(undefined);
    setResult(undefined);
    startTransition(async () => {
      try {
        const response = await forecastDebt({
          debts: ids.map((id) => toDebt(id, form)),
          months: Number(field("months")),
          monthly_income: field("income"),
          monthly_non_debt_expenses: field("expenses"),
          monthly_payment_adjustment: field("payment-change") || "0",
          annual_rate_adjustment: field("rate-change") || "0",
          inr_per_usd: field("fx") || null,
        });
        setResult(response.result);
        setError(response.error);
      } catch {
        setError("The forecast is temporarily unavailable.");
      }
    });
  }

  return (
    <Panel title="Repayment strategy">
      <p className={muted}>
        Forecasts depend on the balances, rates, and monthly budget you enter.
      </p>
      <form onSubmit={submit} className="grid w-full gap-4">
        <FieldSet className={fieldGrid} disabled={pending}>
          <FieldLegend>Scenario assumptions</FieldLegend>
          <TextField
            label="Forecast length (months)"
            name="months"
            type="number"
            min="24"
            max="96"
            defaultValue="24"
            required
          />
          <TextField
            label="Monthly income (USD)"
            name="income"
            inputMode="decimal"
            required
          />
          <TextField
            label="Monthly non-debt expenses (USD)"
            name="expenses"
            inputMode="decimal"
            required
          />
          <TextField
            label="Monthly payment adjustment (USD)"
            name="payment-change"
            inputMode="decimal"
            defaultValue="0"
          />
          <TextField
            label="Annual rate adjustment"
            name="rate-change"
            inputMode="decimal"
            defaultValue="0"
            hint="Use 0.01 to increase all entered APRs by one percentage point."
          />
          <TextField
            label="Exchange rate (INR per USD)"
            name="fx"
            inputMode="decimal"
          />
        </FieldSet>
        <FieldSet
          className="grid min-w-0 gap-4 rounded-xl border p-4"
          disabled={pending}
        >
          <FieldLegend>Your debts</FieldLegend>
          {ids.map((id) => (
            <DebtFields
              key={id}
              id={id}
              prefills={prefills}
              remove={
                ids.length > 1
                  ? () => setIds(ids.filter((item) => item !== id))
                  : undefined
              }
            />
          ))}
          <Button
            variant="outline"
            disabled={ids.length === 30}
            onClick={() => setIds([...ids, nextId.current++])}
          >
            Add debt
          </Button>
        </FieldSet>
        <Button type="submit" disabled={pending}>
          Compare forecasts
        </Button>
      </form>
      <p role="status" className={muted}>
        {pending ? "Calculating forecasts…" : result ? "Forecasts ready." : ""}
      </p>
      {error && <Failure message={error} />}
      {result ? (
        <Comparison result={result} />
      ) : (
        !pending && <p className={muted}>Projected balance unavailable</p>
      )}
    </Panel>
  );
}

function Comparison({ result }: { result: Result }) {
  const forecasts = [
    ["Avalanche", result.avalanche],
    ["Snowball", result.snowball],
  ] as const;
  const savings = result.avalanche_interest_savings_usd;
  const firstDue = result.assumptions.debts
    .filter((debt) => /[1-9]/.test(debt.lender_balance))
    .map((debt) => debt.first_due_on)
    .sort()[0];
  const calendarMonth = (day: string) =>
    Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
  return (
    <div className="grid w-full gap-4">
      <h3 className="font-semibold">Forecast comparison</h3>
      <p className={muted}>
        Monthly debt budget {result.monthly_budget} USD over{" "}
        {result.assumptions.months} months.
      </p>
      {savings !== null && (
        <p className={muted}>
          Avalanche interest savings versus snowball (USD) {savings}
        </p>
      )}
      {result.assumptions.inr_per_usd && (
        <p className={muted}>
          Exchange rate {result.assumptions.inr_per_usd} INR per USD.
        </p>
      )}
      {firstDue &&
        forecasts.some(([, forecast]) => forecast.projection.payoff_on) && (
          <figure className="grid gap-2 text-sm">
            <figcaption>Estimated months to payoff</figcaption>
            {forecasts.map(([name, { projection }]) => {
              const payoff = projection.payoff_on;
              if (!payoff) return <p key={name}>{name} estimate unavailable</p>;
              const elapsed =
                calendarMonth(payoff) - calendarMonth(firstDue) + 1;
              return (
                <label
                  key={name}
                  className="grid grid-cols-[minmax(7rem,auto)_1fr] items-center gap-2"
                >
                  {name} ({elapsed})
                  <meter
                    className="w-full"
                    min={0}
                    max={result.assumptions.months}
                    value={elapsed}
                  />
                </label>
              );
            })}
          </figure>
        )}
      {forecasts.map(([name, forecast]) => (
        <ForecastSchedule
          key={name}
          name={name}
          forecast={forecast}
          debts={result.assumptions.debts}
        />
      ))}
    </div>
  );
}

function ForecastSchedule({
  name,
  forecast,
  debts,
}: {
  name: string;
  forecast: Forecast;
  debts: Debt[];
}) {
  const { installments, payoff_on, warnings } = forecast.projection;
  return (
    <section className="grid gap-3">
      <h4 className="font-semibold">{name}</h4>
      <p className={muted}>
        {payoff_on
          ? `Estimated payoff on ${payoff_on}`
          : "Estimated payoff date unavailable"}
      </p>
      {warnings.length > 0 && (
        <ul className="list-disc ps-5 text-sm">
          {warnings.map((warning, index) => (
            <li key={index}>{warning}</li>
          ))}
        </ul>
      )}
      {installments.length > 0 && (
        <>
          <ul className="list-disc ps-5 text-sm">
            {forecast.totals.map((total) => (
              <li key={total.currency}>
                {total.currency} {total.payment} paid, including{" "}
                {total.interest} interest and {total.fees} fees
              </li>
            ))}
          </ul>
          <DataTable
            caption={`${name} monthly payment breakdown`}
            columns={scheduleColumns(debts)}
            rows={installments}
            rowKey={({ debt_index, installment }) =>
              `${debt_index}-${installment.due_on}`
            }
          />
        </>
      )}
    </section>
  );
}

// The payment schedule's columns: each installment, with its debt's name.
function scheduleColumns(debts: Debt[]) {
  const amount = (key: keyof Installment["installment"], header: string) => ({
    key,
    header,
    align: "end" as const,
    cell: ({ installment }: Installment) => installment[key],
  });
  return [
    {
      key: "due_on",
      header: "Due date",
      cell: ({ installment }: Installment) => installment.due_on,
    },
    {
      key: "debt",
      header: "Debt",
      cell: ({ debt_index }: Installment) => debts[debt_index].name,
    },
    {
      key: "currency",
      header: "Currency",
      cell: ({ debt_index }: Installment) => debts[debt_index].currency,
    },
    amount("payment", "Payment"),
    amount("interest_paid", "Interest paid"),
    amount("fees_paid", "Fees paid"),
    amount("principal_paid", "Principal paid"),
    amount("remaining_balance", "Remaining balance"),
    amount("unpaid_interest", "Unpaid interest"),
  ];
}
