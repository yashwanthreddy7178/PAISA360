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
  // Format the whole part exactly and keep the API's fractional digits.
  const integer = whole === "-0" ? -0 : BigInt(whole);
  const formatted = currencyFormat[currency]
    .formatToParts(integer)
    .map((part) =>
      part.type === "fraction" ? fraction.padEnd(2, "0") : part.value,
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
