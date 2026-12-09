import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/page-layout";
import { FeatureScreen, type Feature } from "../_shell/feature-screen";

const muted = "text-sm text-muted-foreground";

export const metadata = { title: "AI Assistant | Paisa360" };

const feature = {
  title: "Financial assistant",
  description: "Read-only financial assistance",
  action: "New conversation",
} satisfies Feature;

export default function AssistantPage() {
  return (
    <FeatureScreen feature={feature}>
      <AssistantPanel />
    </FeatureScreen>
  );
}

function AssistantPanel() {
  return (
    <Panel title="How can I help with your finances?">
      <p className={muted}>
        Ask about spending, cash flow, budgets or debt projections.
      </p>
      <div
        className="flex flex-wrap items-center gap-3"
        role="group"
        aria-label="Suggested questions"
      >
        <Button variant="outline" disabled>
          Summarize spending
        </Button>
        <Button variant="outline" disabled>
          Compare debt strategies
        </Button>
        <Button variant="outline" disabled>
          Explain cash flow
        </Button>
      </div>
      <div className="grid min-h-30 w-full content-center gap-1 rounded-2xl border bg-muted p-5">
        <p className={muted}>No conversation yet.</p>
      </div>
      <div className="flex w-full items-center gap-3">
        <Input
          aria-label="Financial question"
          placeholder="Ask a financial question…"
          disabled
        />
        <Button disabled>Send</Button>
      </div>
      <p className={muted}>
        AI explanations are informational. Financial calculations come from
        Paisa360 records.
      </p>
    </Panel>
  );
}
