import Link from "next/link";
import { monthLabel, shiftMonth } from "../../../lib/months";

/** Previous and next month links around the month shown. */
export function MonthNav({
  month,
  link,
}: {
  month: string;
  link: (month: string) => string;
}) {
  const previous = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  return (
    <nav className="month-nav" aria-label="Month">
      <Link
        href={link(previous)}
        aria-label={`Previous month, ${monthLabel(previous)}`}
      >
        ← {monthLabel(previous)}
      </Link>
      <strong aria-current="date">{monthLabel(month)}</strong>
      <Link href={link(next)} aria-label={`Next month, ${monthLabel(next)}`}>
        {monthLabel(next)} →
      </Link>
    </nav>
  );
}
