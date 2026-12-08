// Exact arithmetic on the API's decimal strings. Amounts are never rounded and never
// pass through floating point. No runtime imports, so the web tests load it directly.

const decimalPattern = /^(-?)([0-9]+)(?:\.([0-9]+))?$/;
// Only the form Python's str(Decimal) writes, such as "0E-8": other input stays invalid.
const exponentPattern = /^(-?)([0-9]+)(?:\.([0-9]+))?E([+-][0-9]{1,3})$/;
const ZERO = BigInt(0);

/**
 * The same value without an exponent: "0E-8" becomes "0.00000000" and "1E+2" becomes
 * "100". Other strings are returned unchanged. API responses before PFA1-132 wrote some
 * stored values, such as a zero balance, in exponent form.
 */
export function plainDecimal(value: string) {
  const match = exponentPattern.exec(value);
  if (!match) return value;
  const [, sign, whole, fraction = "", exponent] = match;
  const scale = fraction.length - Number(exponent);
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, "");
  if (scale <= 0) {
    return `${sign}${digits === "0" ? "0" : `${digits}${"0".repeat(-scale)}`}`;
  }
  const padded = digits.padStart(scale + 1, "0");
  return `${sign}${padded.slice(0, -scale)}.${padded.slice(-scale)}`;
}

function parts(value: string) {
  const match = decimalPattern.exec(plainDecimal(value));
  if (!match) throw new Error(`Not a decimal amount: ${value}`);
  return {
    negative: match[1] === "-",
    whole: match[2],
    fraction: match[3] ?? "",
  };
}

/** Scaled integers that share one number of decimal places. */
function scaled(values: string[]) {
  const parsed = values.map(parts);
  const scale = Math.max(0, ...parsed.map(({ fraction }) => fraction.length));
  return {
    scale,
    units: parsed.map(({ negative, whole, fraction }) => {
      const units = BigInt(whole + fraction.padEnd(scale, "0"));
      return negative ? -units : units;
    }),
  };
}

function format(total: bigint, scale: number) {
  const negative = total < ZERO;
  const digits = (negative ? -total : total)
    .toString()
    .padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const fraction = scale ? `.${digits.slice(digits.length - scale)}` : "";
  return `${negative ? "-" : ""}${whole}${fraction}`;
}

export function sumDecimals(values: string[]) {
  const { scale, units } = scaled(values);
  return format(
    units.reduce((total, value) => total + value, ZERO),
    scale,
  );
}

export function negateDecimal(value: string) {
  const { negative, whole, fraction } = parts(value);
  return `${negative ? "" : "-"}${whole}${fraction ? `.${fraction}` : ""}`;
}

export function subtractDecimal(left: string, right: string) {
  return sumDecimals([left, negateDecimal(right)]);
}

/** -1, 0 or 1, as `left` is less than, equal to or greater than `right`. */
export function compareDecimal(left: string, right: string) {
  const {
    units: [a, b],
  } = scaled([left, right]);
  return a < b ? -1 : a > b ? 1 : 0;
}

// A loop, not /0+$/: an unanchored pattern backtracks on long runs of zeros.
function withoutTrailingZeros(digits: string) {
  let end = digits.length;
  while (end > 0 && digits[end - 1] === "0") end--;
  return digits.slice(0, end);
}

/** The same amount without trailing fractional zeros: "0.09500000" becomes "0.095". */
export function trimDecimal(value: string) {
  const { negative, whole, fraction } = parts(value);
  const kept = withoutTrailingZeros(fraction);
  const sign = negative && /[1-9]/.test(whole + kept) ? "-" : "";
  return `${sign}${whole.replace(/^0+(?=\d)/, "")}${kept ? `.${kept}` : ""}`;
}

/**
 * `value` times ten to the power `places`, exactly. Shift by 2 to turn a rate such as
 * "0.095" into the percentage "9.5", and by -2 to turn it back.
 */
export function shiftDecimal(value: string, places: number) {
  const { negative, whole, fraction } = parts(value);
  const scale = fraction.length - places;
  const digits = `${whole}${fraction}${"0".repeat(Math.max(0, -scale))}`;
  const units = BigInt(digits);
  return trimDecimal(format(negative ? -units : units, Math.max(0, scale)));
}

/**
 * `part` as a percentage of `whole`, rounded half away from zero to `places` decimal
 * places. Null when `whole` is zero.
 */
export function percentage(part: string, whole: string, places = 0) {
  const {
    units: [numerator, denominator],
  } = scaled([part, whole]);
  if (denominator === ZERO) return null;
  const factor = BigInt(100 * 10 ** places);
  const product = numerator * factor * BigInt(2);
  const doubled = product / denominator;
  const rounded =
    (doubled + (doubled < ZERO ? BigInt(-1) : BigInt(1))) / BigInt(2);
  return format(rounded, places);
}
