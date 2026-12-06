"use client";

import { ErrorState } from "../../../components/ui/feedback";
import { Button } from "../../../components/ui/form";

export default function DashboardError({ retry }: { retry: () => void }) {
  return (
    <ErrorState
      title="Overview unavailable"
      message="Your overview could not be loaded."
      action={<Button onClick={retry}>Retry</Button>}
    />
  );
}
