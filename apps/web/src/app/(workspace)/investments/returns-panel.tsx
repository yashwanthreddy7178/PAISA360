import type { components } from "@paisa360/api-client";
import { recordActivity } from "./actions";
import styles from "./investments.module.css";

type Returns = components["schemas"]["ReturnsView"];

export function ReturnsPanel({
  returns,
  saveError,
}: {
  returns: Returns | null;
  saveError: boolean;
}) {
  if (!returns)
    return <p role="status">Portfolio returns are temporarily unavailable.</p>;

  const metrics = [
    ["Current cost basis", returns.cost_basis],
    ["Market value", returns.market_value],
    ["Realized gain", returns.realized_gain],
    ["Unrealized gain", returns.unrealized_gain],
    ["Dividends", returns.dividends],
    ["Contributions", returns.contributions],
    ["Simple gain", returns.simple_gain],
  ];

  return (
    <section className={styles.panel}>
      <h2>Valuation and returns</h2>
      {saveError && (
        <p role="alert">
          Could not record activity. Check its date and amounts.
        </p>
      )}
      <dl>
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {value == null ? "Unavailable" : `${returns.currency} ${value}`}
            </dd>
          </div>
        ))}
        <dt>Simple return</dt>
        <dd>
          {returns.simple_return_percent == null
            ? "Unavailable"
            : `${returns.simple_return_percent}%`}
        </dd>
        <dt>Time-weighted return</dt>
        <dd>Unavailable. Valuations at each cash flow are required.</dd>
      </dl>
      {returns.missing_activity_fx.length > 0 && (
        <p>Some activity is missing historical FX quotes.</p>
      )}
      <ul>
        {returns.positions
          .filter((position) => position.price_status !== "current")
          .map((position) => (
            <li key={position.holding_id}>
              {position.instrument_key}{" "}
              {position.price_status === "missing"
                ? "price unavailable"
                : `price is stale (as of ${position.price_as_of})`}
            </li>
          ))}
      </ul>
      <h3>Record investment activity</h3>
      <form action={recordActivity} className={styles.form}>
        <label>
          Activity
          <select name="kind">
            <option value="sale">Sale</option>
            <option value="dividend">Dividend</option>
            <option value="contribution">Contribution</option>
          </select>
        </label>
        <label>
          Date
          <input type="date" name="occurred_on" required />
        </label>
        <label>
          Currency
          <select name="currency" defaultValue={returns.currency}>
            <option>USD</option>
            <option>INR</option>
          </select>
        </label>
        <label>
          Amount or sale proceeds
          <input name="amount" inputMode="decimal" required />
        </label>
        <label>
          Disposed cost for sales
          <input name="disposed_cost" inputMode="decimal" />
        </label>
        <p>
          When recording a sale, update the holding to reflect its remaining
          quantity and cost basis.
        </p>
        <button type="submit">Record activity</button>
      </form>
      {returns.activity.length > 0 && (
        <ul>
          {returns.activity.map((entry) => (
            <li key={entry.id}>
              {entry.occurred_on} · {entry.kind} · {entry.currency}{" "}
              {entry.amount}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
