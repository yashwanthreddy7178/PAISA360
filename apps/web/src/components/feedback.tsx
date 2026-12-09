// Loading, error and empty states for a page or panel, built on shadcn/ui's Spinner,
// Alert and Empty, and a status line. Titles are headings, so screen reader users can
// find them.
import type { ReactNode } from "react";
import { AlertCircleIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/**
 * A line such as "Account added.", which screen readers announce when it appears. It
 * stays in the page while empty, so the announcement works, but takes no room there:
 * `empty:absolute` lifts it out of the page's grid, so it adds no gap.
 */
export function StatusLine({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <p
      role="status"
      className={cn("text-sm text-muted-foreground empty:absolute", className)}
    >
      {children}
    </p>
  );
}

export function LoadingState({ message = "Loading…" }: { message?: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border bg-card p-4 text-sm text-muted-foreground">
      <Spinner aria-hidden="true" />
      <p role="status">{message}</p>
    </div>
  );
}

type FeedbackProps = {
  title: string;
  message: string;
  action?: ReactNode;
};

export function ErrorState({ title, message, action }: FeedbackProps) {
  return (
    <div className="grid justify-items-start gap-3">
      <Alert variant="destructive">
        <AlertCircleIcon aria-hidden="true" />
        <AlertTitle>
          <h2>{title}</h2>
        </AlertTitle>
        <AlertDescription>{message}</AlertDescription>
      </Alert>
      {action}
    </div>
  );
}

export function EmptyState({ title, message, action }: FeedbackProps) {
  return (
    <Empty className="border bg-card p-8">
      <EmptyHeader>
        <EmptyTitle>
          <h2>{title}</h2>
        </EmptyTitle>
        <EmptyDescription>{message}</EmptyDescription>
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}
