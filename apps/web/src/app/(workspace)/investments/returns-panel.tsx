import type { components } from "@paisa360/api-client";
import { DateField, SelectField, TextField } from "@/components/fields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/page-layout";
import { recordActivity } from "./actions";

type Returns = components["schemas"]["ReturnsView"];

export function ReturnsPanel({
  returns,
  saveError,
}: {
  returns: Returns | null;
  saveError: boolean;
}) {
  if (!returns)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Portfolio returns are temporarily unavailable.
      </p>
    );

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
    <Panel title="Valuation and returns">
      {saveError && (
        <Alert variant="destructive">
          <AlertDescription>
            Could not record activity. Check its date and amounts.
          </AlertDescription>
        </Alert>
      )}
      <dl className="grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3 text-sm [&_dd]:font-semibold [&_dt]:text-muted-foreground">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {value == null ? "Unavailable" : `${returns.currency} ${value}`}
            </dd>
          </div>
        ))}
        <div>
          <dt>Simple return</dt>
          <dd>
            {returns.simple_return_percent == null
              ? "Unavailable"
              : `${returns.simple_return_percent}%`}
          </dd>
        </div>
        <div className="col-span-full">
          <dt>Time-weighted return</dt>
          <dd>Unavailable. Valuations at each cash flow are required.</dd>
        </div>
      </dl>
      {returns.missing_activity_fx.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Some activity is missing historical FX quotes.
        </p>
      )}
      <ul className="list-disc ps-5 text-sm text-muted-foreground empty:hidden">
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
      <h3 className="mt-2 font-semibold">Record investment activity</h3>
      <form
        action={recordActivity}
        className="grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3"
      >
        <SelectField label="Activity" name="kind">
          <option value="sale">Sale</option>
          <option value="dividend">Dividend</option>
          <option value="contribution">Contribution</option>
        </SelectField>
        <DateField label="Date" name="occurred_on" />
        <SelectField
          label="Currency"
          name="currency"
          defaultValue={returns.currency}
        >
          <option>USD</option>
          <option>INR</option>
        </SelectField>
        <TextField
          label="Amount or sale proceeds"
          name="amount"
          inputMode="decimal"
          required
        />
        <TextField
          label="Disposed cost for sales"
          name="disposed_cost"
          inputMode="decimal"
          hint="When recording a sale, update the holding to reflect its remaining quantity and cost basis."
        />
        <Button type="submit" className="self-end">
          Record activity
        </Button>
      </form>
      {returns.activity.length > 0 && (
        <ul className="list-disc ps-5 text-sm text-muted-foreground">
          {returns.activity.map((entry) => (
            <li key={entry.id}>
              {entry.occurred_on} · {entry.kind} · {entry.currency}{" "}
              {entry.amount}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
