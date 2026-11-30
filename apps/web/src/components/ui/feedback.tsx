import type { ReactNode } from "react";

export function LoadingState({ message = "Loading…" }: { message?: string }) {
  return (
    <p className="ui-feedback" role="status">
      {message}
    </p>
  );
}

type FeedbackProps = {
  title: string;
  message: string;
  action?: ReactNode;
};

export function ErrorState({ title, message, action }: FeedbackProps) {
  return (
    <div className="ui-feedback">
      <div role="alert">
        <h2>{title}</h2>
        <p>{message}</p>
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ title, message, action }: FeedbackProps) {
  return (
    <div className="ui-feedback">
      <h2>{title}</h2>
      <p>{message}</p>
      {action}
    </div>
  );
}
