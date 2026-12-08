import type { components } from "@paisa360/api-client";
import { PlaidProductFallback } from "../../../components/plaid/product-fallback";
import { EmptyState, ErrorState } from "../../../components/ui/feedback";
import { readFinance } from "../../../lib/finance-api";
import { deleteHolding, saveHolding } from "./actions";
import { ReturnsPanel } from "./returns-panel";
import styles from "./investments.module.css";

export const metadata = { title: "Investments | Paisa360" };

type Holding = components["schemas"]["HoldingView"];
type Allocation = components["schemas"]["PortfolioAllocation"];

function AllocationPanel({ allocation }: { allocation: Allocation | null }) {
  return (
    <section className={styles.panel}>
      <h2>Portfolio allocation</h2>
      <form method="get" className={styles.form}>
        <label>
          Valuation currency
          <select name="currency" defaultValue={allocation?.currency ?? "USD"}>
            <option>USD</option>
            <option>INR</option>
          </select>
        </label>
        <button type="submit">Apply currency</button>
      </form>
      {allocation === null && <p>Allocation is temporarily unavailable.</p>}
      {allocation?.status === "empty" && (
        <p>Add a holding to see allocation.</p>
      )}
      {allocation?.status === "zero_value" && <p>Portfolio value is zero.</p>}
      {allocation?.status === "incomplete" && (
        <p>
          Allocation unavailable. Missing prices for{" "}
          {allocation.missing_prices.length} holdings and FX quotes for{" "}
          {allocation.missing_fx.length} holdings.
        </p>
      )}
      {allocation?.status === "complete" && (
        <>
          {(
            [
              ["Asset class", allocation.by_asset_class],
              ["Country", allocation.by_country],
              ["Holding currency", allocation.by_currency],
            ] as const
          ).map(([title, groups]) => (
            <div key={title}>
              <h3>{title}</h3>
              <ul>
                {groups.map((group) => (
                  <li key={group.name}>
                    {group.name} {group.percentage}%
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <p>
            Valued using recorded manual prices and stored FX quotes for
            currency conversions.
          </p>
        </>
      )}
    </section>
  );
}

function HoldingForm({ holding }: { holding?: Holding }) {
  return (
    <form
      className={styles.form}
      action={saveHolding.bind(null, holding?.id ?? null)}
    >
      <label>
        Instrument
        <input
          name="instrument_key"
          defaultValue={holding?.instrument_key}
          required
          maxLength={200}
        />
      </label>
      <label>
        Quantity
        <input
          name="quantity"
          defaultValue={holding?.quantity}
          inputMode="decimal"
          required
        />
      </label>
      <label>
        Total acquisition cost
        <input
          name="acquisition_cost"
          defaultValue={holding?.acquisition_cost}
          inputMode="decimal"
          required
        />
      </label>
      <label>
        Currency
        <select name="currency" defaultValue={holding?.currency ?? "USD"}>
          <option>USD</option>
          <option>INR</option>
        </select>
      </label>
      <label>
        Asset class
        <input
          name="asset_class"
          defaultValue={holding?.asset_class}
          required
          maxLength={200}
        />
      </label>
      <label>
        Country code
        <input
          name="country"
          defaultValue={holding?.country}
          placeholder="US"
          required
          pattern="[A-Z]{2}"
          maxLength={2}
        />
      </label>
      <label>
        Manual unit price
        <input
          name="unit_price"
          defaultValue={holding?.unit_price ?? ""}
          inputMode="decimal"
        />
      </label>
      <label>
        Price timestamp
        <input
          name="price_as_of"
          defaultValue={holding?.price_as_of ?? ""}
          placeholder="2026-01-01T16:00:00Z"
        />
      </label>
      <p>
        Enter the price and its ISO 8601 timestamp together, including the time
        zone.
      </p>
      <button type="submit">{holding ? "Save holding" : "Add holding"}</button>
    </form>
  );
}

export default async function InvestmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; currency?: string }>;
}) {
  const { error, currency } = await searchParams;
  const valuationCurrency = currency === "INR" ? "INR" : "USD";
  const [holdings, allocation, returns] = await Promise.all([
    readFinance<Holding[]>("holdings"),
    readFinance<Allocation>(
      `portfolio/allocation?currency=${valuationCurrency}`,
    ),
    readFinance<components["schemas"]["ReturnsView"]>(
      `portfolio/returns?currency=${valuationCurrency}`,
    ),
  ]);
  return (
    <div className={styles.screen}>
      <header>
        <h1>Investments</h1>
        <p>Track manual holdings and acquisition costs.</p>
      </header>
      <PlaidProductFallback product="investments" />
      {error === "save" && (
        <p role="alert">
          Could not save the holding. Check the amounts and price timestamp,
          then try again.
        </p>
      )}
      {error === "delete" && (
        <p role="alert">Could not delete the holding. Refresh and try again.</p>
      )}
      <AllocationPanel allocation={allocation} />
      <ReturnsPanel returns={returns} saveError={error === "activity"} />
      {holdings === null ? (
        <ErrorState
          title="Holdings are unavailable"
          message="Reload the page to try again."
        />
      ) : (
        <>
          <section className={styles.panel}>
            <h2>Add holding</h2>
            <HoldingForm />
          </section>
          <section className={styles.panel}>
            <h2>Holdings</h2>
            {holdings.length === 0 && (
              <EmptyState
                title="No holdings yet"
                message="Add a holding above to track its value and returns."
              />
            )}
            {holdings.map((holding) => (
              <details key={holding.id}>
                <summary>
                  {holding.instrument_key} ·{" "}
                  {holding.market_value === null
                    ? "Price unavailable"
                    : `${holding.currency} ${holding.market_value.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1")}`}
                </summary>
                <HoldingForm holding={holding} />
                <form action={deleteHolding.bind(null, holding.id)}>
                  <button type="submit">Delete holding</button>
                </form>
              </details>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
