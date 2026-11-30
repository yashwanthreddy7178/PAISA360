import { Button } from "../../../components/ui/form";
import { FeatureScreen, type Feature } from "../feature-screen";
import styles from "./imports.module.css";

export const metadata = { title: "Documents | Paisa360" };

const feature = {
  title: "Documents and imports",
  description: "Import bank statements and repayment schedules",
  action: "Upload statement",
  sections: [
    {
      title: "Import history",
      rows: [
        ["Checking statement.csv", "Validated · 42 records", "Complete"],
        ["Education loan schedule.pdf", "Review required", "Pending"],
        ["Credit card statement.csv", "Duplicate detected", "Skipped"],
      ],
    },
  ],
} satisfies Feature;

export default function ImportsPage() {
  return (
    <FeatureScreen feature={feature} className={styles.screen}>
      <ImportPanel />
    </FeatureScreen>
  );
}

function ImportPanel() {
  return (
    <section className={`feature-card feature-panel ${styles.importPanel}`}>
      <h2>Import financial records</h2>
      <p>CSV, Excel or PDF. Review extracted rows before saving.</p>
      <Button disabled>Choose file</Button>
      <p>Financial records are saved after you confirm the preview.</p>
    </section>
  );
}
