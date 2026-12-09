import type { components } from "@paisa360/api-client";
import { PlaidProductFallback } from "../../../components/plaid/product-fallback";
import { EmptyState, ErrorState } from "@/components/feedback";
import { SelectField, TextField } from "@/components/fields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Page, PageHeader, Panel } from "@/components/page-layout";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { readFinance } from "../../../lib/finance-api";
import { deleteHolding, saveHolding } from "./actions";
import { ReturnsPanel } from "./returns-panel";

export const metadata = { title: "Investments | Paisa360" };

type Holding = components["schemas"]["HoldingView"];
type Allocation = components["schemas"]["PortfolioAllocation"];

function AllocationPanel({ allocation }: { allocation: Allocation | null }) {
  return (
    <Panel title="Portfolio allocation">
      <form
        method="get"
        className="grid w-full max-w-md grid-cols-[minmax(0,1fr)_auto] items-end gap-3"
      >
        <SelectField
          label="Valuation currency"
          name="currency"
          defaultValue={allocation?.currency ?? "USD"}
        >
          <option>USD</option>
          <option>INR</option>
        </SelectField>
        <Button type="submit" variant="outline">
          Apply currency
        </Button>
      </form>
      {allocation === null && (
        <p className="text-sm text-muted-foreground">
          Allocation is temporarily unavailable.
        </p>
      )}
      {allocation?.status === "empty" && (
        <p className="text-sm text-muted-foreground">
          Add a holding to see allocation.
        </p>
      )}
      {allocation?.status === "zero_value" && (
        <p className="text-sm text-muted-foreground">
          Portfolio value is zero.
        </p>
      )}
      {allocation?.status === "incomplete" && (
        <p className="text-sm text-muted-foreground">
          Allocation unavailable. Missing prices for{" "}
          {allocation.missing_prices.length} holdings and FX quotes for{" "}
          {allocation.missing_fx.length} holdings.
        </p>
      )}
      {allocation?.status === "complete" && (
        <div className="grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-4">
          {(
            [
              ["Asset class", allocation.by_asset_class],
              ["Country", allocation.by_country],
              ["Holding currency", allocation.by_currency],
            ] as const
          ).map(([title, groups]) => (
            <div key={title} className="text-sm">
              <h3 className="mb-1 font-semibold">{title}</h3>
              <ul className="grid gap-0.5 text-muted-foreground">
                {groups.map((group) => (
                  <li key={group.name}>
                    {group.name} {group.percentage}%
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <p className="col-span-full text-sm text-muted-foreground">
            Valued using recorded manual prices and stored FX quotes for
            currency conversions.
          </p>
        </div>
      )}
    </Panel>
  );
}

function HoldingForm({ holding }: { holding?: Holding }) {
  return (
    <form
      className="grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3"
      action={saveHolding.bind(null, holding?.id ?? null)}
    >
      <TextField
        label="Instrument"
        name="instrument_key"
        defaultValue={holding?.instrument_key}
        required
        maxLength={200}
      />
      <TextField
        label="Quantity"
        name="quantity"
        defaultValue={holding?.quantity}
        inputMode="decimal"
        required
      />
      <TextField
        label="Total acquisition cost"
        name="acquisition_cost"
        defaultValue={holding?.acquisition_cost}
        inputMode="decimal"
        required
      />
      <SelectField
        label="Currency"
        name="currency"
        defaultValue={holding?.currency ?? "USD"}
      >
        <option>USD</option>
        <option>INR</option>
      </SelectField>
      <TextField
        label="Asset class"
        name="asset_class"
        defaultValue={holding?.asset_class}
        required
        maxLength={200}
      />
      <TextField
        label="Country code"
        name="country"
        defaultValue={holding?.country}
        placeholder="US"
        required
        pattern="[A-Z]{2}"
        maxLength={2}
      />
      <TextField
        label="Manual unit price"
        name="unit_price"
        defaultValue={holding?.unit_price ?? ""}
        inputMode="decimal"
      />
      <TextField
        label="Price timestamp"
        name="price_as_of"
        defaultValue={holding?.price_as_of ?? ""}
        placeholder="2026-01-01T16:00:00Z"
        hint="Enter the price and its ISO 8601 timestamp together, including the time zone."
      />
      <Button type="submit" className="self-end">
        {holding ? "Save holding" : "Add holding"}
      </Button>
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
    <Page>
      <PageHeader
        title="Investments"
        description="Track manual holdings and acquisition costs."
      />
      <PlaidProductFallback product="investments" />
      {error === "save" && (
        <Alert variant="destructive">
          <AlertDescription>
            Could not save the holding. Check the amounts and price timestamp,
            then try again.
          </AlertDescription>
        </Alert>
      )}
      {error === "delete" && (
        <Alert variant="destructive">
          <AlertDescription>
            Could not delete the holding. Refresh and try again.
          </AlertDescription>
        </Alert>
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
          <Panel title="Add holding">
            <HoldingForm />
          </Panel>
          <Panel title="Holdings" className="items-stretch">
            {holdings.length === 0 && (
              <EmptyState
                title="No holdings yet"
                message="Add a holding above to track its value and returns."
              />
            )}
            {holdings.map((holding) => (
              <Collapsible key={holding.id}>
                <CollapsibleTrigger asChild>
                  <Button variant="ghost" className="w-full justify-start">
                    {holding.instrument_key} ·{" "}
                    {holding.market_value === null
                      ? "Price unavailable"
                      : `${holding.currency} ${holding.market_value.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1")}`}
                  </Button>
                </CollapsibleTrigger>
                {/* Kept in the page while closed, as the <details> it replaced was. */}
                <CollapsibleContent
                  forceMount
                  className="grid gap-3 py-3 data-[state=closed]:hidden"
                >
                  <HoldingForm holding={holding} />
                  <form action={deleteHolding.bind(null, holding.id)}>
                    <Button type="submit" variant="destructive">
                      Delete holding
                    </Button>
                  </form>
                </CollapsibleContent>
              </Collapsible>
            ))}
          </Panel>
        </>
      )}
    </Page>
  );
}
