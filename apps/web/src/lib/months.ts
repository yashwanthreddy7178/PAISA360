// Calendar months as YYYY-MM strings, in UTC as the API counts them. No runtime imports,
// so the web tests load it directly.

const monthPattern = /^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/;
const longMonth = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** The UTC date, as YYYY-MM-DD. */
export function todayUtc(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/** A valid month from a URL value, or `fallback`. */
export function readMonth(value: unknown, fallback: string) {
  return typeof value === "string" && monthPattern.test(value)
    ? value
    : fallback;
}

/** The month `delta` months after `month`; negative goes back. */
export function shiftMonth(month: string, delta: number) {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + delta, 1))
    .toISOString()
    .slice(0, 7);
}

export function monthLabel(month: string) {
  return longMonth.format(new Date(`${month}-01T00:00:00Z`));
}

/** The month's first day and the first day after it, as the API's date range. */
export function monthRange(month: string) {
  return { start: `${month}-01`, end: `${shiftMonth(month, 1)}-01` };
}
