import Link from "next/link";
import { FeatureHeader } from "../../_shell/feature-screen";
import { Button } from "@/components/ui/button";
import styles from "./connect.module.css";
import { PlaidConnect } from "./plaid-connect";

export const metadata = { title: "Connect an account | Paisa360" };

export default function ConnectAccountPage() {
  return (
    <div className={`feature-screen ${styles.screen}`}>
      <FeatureHeader
        title="Connect an account"
        description="Secure read-only bank connectivity"
      >
        <Button asChild variant="outline">
          <Link href="/accounts">Back to accounts</Link>
        </Button>
      </FeatureHeader>
      <section className="feature-card feature-panel">
        <h2>Connect with Plaid</h2>
        <p>Link eligible US institutions through Plaid’s authorized flow.</p>
        <PlaidConnect />
        <p>Paisa360 uses read-only access to linked bank accounts.</p>
      </section>
      <section className="feature-card feature-panel">
        <h2>Add an account manually</h2>
        <p>
          For Indian institutions and unsupported lenders, use manual tracking
          or import.
        </p>
        <Button asChild variant="outline">
          <Link href="/accounts#add-manual-account">Add manual account</Link>
        </Button>
      </section>
    </div>
  );
}
