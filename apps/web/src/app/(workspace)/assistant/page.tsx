import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FeatureScreen, type Feature } from "../_shell/feature-screen";
import styles from "./assistant.module.css";

export const metadata = { title: "AI Assistant | Paisa360" };

const feature = {
  title: "Financial assistant",
  description: "Read-only financial assistance",
  action: "New conversation",
} satisfies Feature;

export default function AssistantPage() {
  return (
    <FeatureScreen feature={feature} className={styles.screen}>
      <AssistantPanel />
    </FeatureScreen>
  );
}

function AssistantPanel() {
  return (
    <section className="feature-card feature-panel">
      <h2>How can I help with your finances?</h2>
      <p>Ask about spending, cash flow, budgets or debt projections.</p>
      <div
        className="feature-chips"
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
      <div className={`feature-callout ${styles.conversation}`}>
        <p>No conversation yet.</p>
      </div>
      <div className={styles.composer}>
        <Input
          aria-label="Financial question"
          placeholder="Ask a financial question…"
          disabled
        />
        <Button disabled>Send</Button>
      </div>
      <p>
        AI explanations are informational. Financial calculations come from
        Paisa360 records.
      </p>
    </section>
  );
}
