type Currency = "USD" | "INR";

const decimalString = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

const currencyFormat = {
  USD: new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }),
  INR: new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }),
};

export function Money({
  amount,
  currency,
  showCurrencyCode = true,
}: {
  amount: string | null | undefined;
  currency: Currency;
  showCurrencyCode?: boolean;
}) {
  if (
    amount == null ||
    !decimalString.test(amount) ||
    amount.trim() !== amount
  ) {
    return <span className="ui-money">Unavailable</span>;
  }

  const [whole, fraction = ""] = amount.split(".");
  // Format the whole part exactly. Keep every significant fractional digit, without
  // rounding, but drop trailing zeros past two places: the API stores amounts with
  // eight decimal places, so 12.50000000 shows as 12.50.
  const integer = whole === "-0" ? -0 : BigInt(whole);
  const formatted = currencyFormat[currency]
    .formatToParts(integer)
    .map((part) =>
      part.type === "fraction"
        ? fraction.replace(/0+$/, "").padEnd(2, "0")
        : part.value,
    )
    .join("");

  return (
    <span className="ui-money">
      {formatted}{" "}
      {showCurrencyCode ? (
        currency
      ) : (
        <span className="sr-only">{currency}</span>
      )}
    </span>
  );
}
