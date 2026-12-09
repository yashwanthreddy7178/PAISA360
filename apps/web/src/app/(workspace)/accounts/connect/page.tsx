import Link from "next/link";
import { Page, PageHeader, Panel } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { PlaidConnect } from "./plaid-connect";

const muted = "text-sm text-muted-foreground";

export const metadata = { title: "Connect an account | Paisa360" };

export default function ConnectAccountPage() {
  return (
    <Page>
      <PageHeader
        title="Connect an account"
        description="Secure read-only bank connectivity"
      >
        <Button asChild variant="outline">
          <Link href="/accounts">Back to accounts</Link>
        </Button>
      </PageHeader>
      <Panel title="Connect with Plaid">
        <p className={muted}>
          Link eligible US institutions through Plaid’s authorized flow.
        </p>
        <PlaidConnect />
        <p className={muted}>
          Paisa360 uses read-only access to linked bank accounts.
        </p>
      </Panel>
      <Panel title="Add an account manually">
        <p className={muted}>
          For Indian institutions and unsupported lenders, use manual tracking
          or import.
        </p>
        <Button asChild variant="outline">
          <Link href="/accounts#add-manual-account">Add manual account</Link>
        </Button>
      </Panel>
    </Page>
  );
}
