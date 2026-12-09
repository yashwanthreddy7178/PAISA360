import Link from "next/link";
import { Button } from "@/components/ui/button";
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
    <nav
      className="flex flex-wrap items-center gap-3 text-sm"
      aria-label="Month"
    >
      <Button
        asChild
        variant="ghost"
        size="sm"
        className="font-semibold text-primary"
      >
        <Link
          href={link(previous)}
          aria-label={`Previous month, ${monthLabel(previous)}`}
        >
          ← {monthLabel(previous)}
        </Link>
      </Button>
      <strong aria-current="date">{monthLabel(month)}</strong>
      <Button
        asChild
        variant="ghost"
        size="sm"
        className="font-semibold text-primary"
      >
        <Link href={link(next)} aria-label={`Next month, ${monthLabel(next)}`}>
          {monthLabel(next)} →
        </Link>
      </Button>
    </nav>
  );
}
