import { plainDecimal } from "../lib/decimal.ts";

type Currency = "USD" | "INR";

const decimalString = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

const currencyFormat = {
  USD: new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }),
  INR: new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }),
};

// Drop trailing zeros past two places. A loop, so long input can't make a regular
// expression backtrack.
function centsOrMore(fraction: string) {
  let end = fraction.length;
  while (end > 2 && fraction[end - 1] === "0") end--;
  return fraction.slice(0, end).padEnd(2, "0");
}

export function Money({
  amount: value,
  currency,
  showCurrencyCode = true,
}: {
  amount: string | null | undefined;
  currency: Currency;
  showCurrencyCode?: boolean;
}) {
  const amount = value == null ? value : plainDecimal(value);
  if (
    amount == null ||
    !decimalString.test(amount) ||
    amount.trim() !== amount
  ) {
    return <span className="tabular-nums">Unavailable</span>;
  }

  const [whole, fraction = ""] = amount.split(".");
  // Format the whole part exactly. Keep every significant fractional digit, without
  // rounding, but drop trailing zeros past two places: the API stores amounts with
  // eight decimal places, so 12.50000000 shows as 12.50.
  const integer = whole === "-0" ? -0 : BigInt(whole);
  const formatted = currencyFormat[currency]
    .formatToParts(integer)
    .map((part) =>
      part.type === "fraction" ? centsOrMore(fraction) : part.value,
    )
    .join("");

  return (
    <span className="tabular-nums">
      {formatted}{" "}
      {showCurrencyCode ? (
        currency
      ) : (
        <span className="sr-only">{currency}</span>
      )}
    </span>
  );
}
