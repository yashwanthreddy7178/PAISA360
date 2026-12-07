"use client";

import type { components } from "@paisa360/api-client";
import {
  Fragment,
  useRef,
  useState,
  useTransition,
  type SubmitEvent,
} from "react";
import { Button, TextField } from "../../../components/ui/form";
import { forecastDebt } from "./actions";
import type { ForecastPrefill } from "./debt-view";
import styles from "./debts.module.css";

type Result = components["schemas"]["ScenarioResult"];
type Debt = components["schemas"]["DebtInput"];
type Forecast = components["schemas"]["Forecast"];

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
    <fieldset className={styles.fields}>
      <legend>Debt {id}</legend>
      {prefills.length > 0 && (
        <label className={styles.wide}>
          Fill in from a stored debt
          <select
            className="ui-input"
            value={chosen?.id ?? ""}
            onChange={(event) =>
              setChosen(
                prefills.find((prefill) => prefill.id === event.target.value),
              )
            }
          >
            <option value="">Enter the details yourself</option>
            {prefills.map((prefill) => (
              <option key={prefill.id} value={prefill.id}>
                {prefill.name} ({prefill.currency})
              </option>
            ))}
          </select>
        </label>
      )}
      {/* A new key remounts the fields, so they take the chosen debt's values. */}
      <Fragment key={chosen?.id ?? "blank"}>
        <DebtDetails id={id} prefill={chosen} />
      </Fragment>
      {remove && (
        <Button onClick={remove} aria-label={`Remove debt ${id}`}>
          Remove debt
        </Button>
      )}
    </fieldset>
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
      <label>
        Contractual currency
        <select
          className="ui-input"
          name={`${id}-currency`}
          defaultValue={prefill?.currency ?? "USD"}
        >
          <option>USD</option>
          <option>INR</option>
        </select>
      </label>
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
      <label>
        Balance date
        <input
          className="ui-input"
          name={`${id}-balance-date`}
          type="date"
          defaultValue={prefill?.balanceDate}
          required
        />
      </label>
      <label>
        Next due date
        <input
          className="ui-input"
          name={`${id}-due-date`}
          type="date"
          required
        />
      </label>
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
      <label>
        Accrual basis
        <select className="ui-input" name={`${id}-basis`}>
          <option value="monthly">Monthly</option>
          <option value="daily_simple">Daily simple</option>
        </select>
      </label>
      <label className={styles.wide}>
        APR history
        <small id={`debt-rate-help-${id}`}>
          Enter one effective date and annual rate per line, for example
          2026-01-01 0.12 for 12%. Leave blank if APR is unavailable.
        </small>
        <textarea
          className="ui-input"
          name={`${id}-rates`}
          aria-describedby={`debt-rate-help-${id}`}
          defaultValue={prefill?.rates}
          rows={3}
        />
      </label>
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
    <section className="feature-card feature-panel">
      <h2>Repayment strategy</h2>
      <p>
        Forecasts depend on the balances, rates, and monthly budget you enter.
      </p>
      <form onSubmit={submit} className={styles.form}>
        <fieldset className={styles.fields} disabled={pending}>
          <legend>Scenario assumptions</legend>
          <label>
            Forecast length (months)
            <input
              className="ui-input"
              name="months"
              type="number"
              min="24"
              max="96"
              defaultValue="24"
              required
            />
          </label>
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
        </fieldset>
        <fieldset className={styles.debts} disabled={pending}>
          <legend>Your debts</legend>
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
            disabled={ids.length === 30}
            onClick={() => setIds([...ids, nextId.current++])}
          >
            Add debt
          </Button>
        </fieldset>
        <Button type="submit" disabled={pending}>
          Compare forecasts
        </Button>
      </form>
      <p role="status">
        {pending ? "Calculating forecasts…" : result ? "Forecasts ready." : ""}
      </p>
      {error && <p role="alert">{error}</p>}
      {result ? (
        <Comparison result={result} />
      ) : (
        !pending && <p>Projected balance unavailable</p>
      )}
    </section>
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
    <div className={styles.form}>
      <h3>Forecast comparison</h3>
      <p>
        Monthly debt budget {result.monthly_budget} USD over{" "}
        {result.assumptions.months} months.
      </p>
      {savings !== null && (
        <p>Avalanche interest savings versus snowball (USD) {savings}</p>
      )}
      {result.assumptions.inr_per_usd && (
        <p>Exchange rate {result.assumptions.inr_per_usd} INR per USD.</p>
      )}
      {firstDue &&
        forecasts.some(([, forecast]) => forecast.projection.payoff_on) && (
          <figure className={styles.payoffChart}>
            <figcaption>Estimated months to payoff</figcaption>
            {forecasts.map(([name, { projection }]) => {
              const payoff = projection.payoff_on;
              if (!payoff) return <p key={name}>{name} estimate unavailable</p>;
              const elapsed =
                calendarMonth(payoff) - calendarMonth(firstDue) + 1;
              return (
                <label key={name}>
                  {name} ({elapsed})
                  <meter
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
    <section className={styles.form}>
      <h4>{name}</h4>
      <p>
        {payoff_on
          ? `Estimated payoff on ${payoff_on}`
          : "Estimated payoff date unavailable"}
      </p>
      {warnings.length > 0 && (
        <ul>
          {warnings.map((warning, index) => (
            <li key={index}>{warning}</li>
          ))}
        </ul>
      )}
      {installments.length > 0 && (
        <>
          <ul>
            {forecast.totals.map((total) => (
              <li key={total.currency}>
                {total.currency} {total.payment} paid, including{" "}
                {total.interest} interest and {total.fees} fees
              </li>
            ))}
          </ul>
          <div
            className={styles.tableScroll}
            role="region"
            aria-label={`${name} payment schedule`}
            tabIndex={0}
          >
            <table>
              <caption>{name} monthly payment breakdown</caption>
              <thead>
                <tr>
                  {[
                    "Due date",
                    "Debt",
                    "Currency",
                    "Payment",
                    "Interest paid",
                    "Fees paid",
                    "Principal paid",
                    "Remaining balance",
                    "Unpaid interest",
                  ].map((heading) => (
                    <th key={heading} scope="col">
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {installments.map(({ debt_index, installment }) => (
                  <tr key={`${debt_index}-${installment.due_on}`}>
                    <td>{installment.due_on}</td>
                    <td>{debts[debt_index].name}</td>
                    <td>{debts[debt_index].currency}</td>
                    <td>{installment.payment}</td>
                    <td>{installment.interest_paid}</td>
                    <td>{installment.fees_paid}</td>
                    <td>{installment.principal_paid}</td>
                    <td>{installment.remaining_balance}</td>
                    <td>{installment.unpaid_interest}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
