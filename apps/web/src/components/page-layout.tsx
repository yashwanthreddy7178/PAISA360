// The parts every workspace page is made of: a header, summary figures, and panels of
// rows or progress bars. Built on shadcn/ui's Card and Progress, styled with Tailwind.
import type { ComponentProps, ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

/** A page's parts, stacked with even spacing. */
export function Page({ className, ...props }: ComponentProps<"div">) {
  return (
    <div className={cn("grid gap-5.5 max-md:gap-4", className)} {...props} />
  );
}

/** The page's title and a line about it, with the page's main action beside them. */
export function PageHeader({
  title,
  description,
  children,
}: {
  title: ReactNode;
  description: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="grid gap-1.25 leading-[normal]">
        <h1 className="text-3xl font-semibold">{title}</h1>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </header>
  );
}

// A card's padding: 20px, and 14px on a phone.
const cardSpacing =
  "px-(--card-spacing) [--card-spacing:--spacing(5)] max-md:[--card-spacing:--spacing(3.5)]";

/**
 * Summary figures in a row of cards: three across, or as many as fit on a phone. Put
 * a `Metric` in it for each figure.
 */
export function Metrics({ className, ...props }: ComponentProps<"dl">) {
  return (
    <dl
      className={cn(
        "grid max-w-195 grid-cols-3 gap-4 max-md:grid-cols-[repeat(auto-fit,minmax(min(100%,120px),1fr))] max-md:gap-2.5",
        className,
      )}
      {...props}
    />
  );
}

/** One summary figure: what it is, the amount, and a line about it. */
export function Metric({
  label,
  value,
  detail,
  className,
  valueClassName,
}: {
  label: ReactNode;
  value: ReactNode;
  detail?: ReactNode;
  className?: string;
  valueClassName?: string;
}) {
  return (
    <Card
      className={cn(
        cardSpacing,
        "gap-1.5 text-muted-foreground wrap-anywhere",
        className,
      )}
    >
      <dt>{label}</dt>
      <dd
        className={cn(
          "text-[clamp(1rem,2vw,1.6875rem)] font-semibold text-card-foreground",
          valueClassName,
        )}
      >
        {value}
      </dd>
      {detail !== undefined && <dd>{detail}</dd>}
    </Card>
  );
}

/**
 * A card holding one part of a page, under a heading. Give `titleId` to make it a
 * region named by its heading, which screen reader users can jump to.
 */
export function Panel({
  title,
  titleId,
  className,
  children,
  ...props
}: ComponentProps<typeof Card> & { title?: ReactNode; titleId?: string }) {
  return (
    <Card
      role={titleId ? "region" : undefined}
      aria-labelledby={titleId}
      className={cn(cardSpacing, "items-start gap-2.5", className)}
      {...props}
    >
      {title !== undefined && (
        <h2 id={titleId} className="text-lg font-semibold">
          {title}
        </h2>
      )}
      {children}
    </Card>
  );
}

/** A list of `Row`s, full width in a `Panel`. */
export function Rows({ className, ...props }: ComponentProps<"ul">) {
  return <ul className={cn("w-full", className)} {...props} />;
}

/**
 * One item in `Rows`: a name and a muted line about it, with a figure or a link at
 * the end. `children` go under the line, such as a button for the item.
 */
export function Row({
  title,
  detail,
  value,
  action,
  children,
}: {
  title: ReactNode;
  detail?: ReactNode;
  /** A figure, shown in bold. */
  value?: ReactNode;
  /** A link or button, in place of a figure. */
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="grid min-h-19 grid-cols-[minmax(0,1fr)_fit-content(45%)] items-center gap-3 text-sm wrap-anywhere max-md:min-h-16">
      <div>
        <h3>{title}</h3>
        {detail !== undefined && (
          <p className="text-muted-foreground">{detail}</p>
        )}
        {children}
      </div>
      {value !== undefined && <strong className="text-end">{value}</strong>}
      {action}
    </li>
  );
}

/** A list of `ProgressRow`s, full width in a `Panel`. */
export function ProgressRows({ className, ...props }: ComponentProps<"ul">) {
  return (
    <ul className={cn("grid w-full gap-2.5 text-sm", className)} {...props} />
  );
}

/**
 * One item in `ProgressRows`: a name and figures above a bar. `percent` runs from 0 to
 * 100, and `barLabel` names the bar for screen readers.
 */
export function ProgressRow({
  label,
  detail,
  percent,
  barLabel,
  children,
}: {
  label: ReactNode;
  detail: ReactNode;
  percent: number;
  barLabel: string;
  children?: ReactNode;
}) {
  return (
    <li>
      <div className="mb-1.5 flex justify-between gap-2">
        <span>{label}</span>
        <span className="text-end text-muted-foreground">{detail}</span>
      </div>
      <Progress
        value={percent}
        aria-label={barLabel}
        className="h-2.5 bg-accent"
      />
      {children}
    </li>
  );
}
