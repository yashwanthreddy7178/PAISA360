"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Panel } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { getPlaidAdvancedCapabilities } from "./capability-action";

const fallback = {
  liabilities:
    "Plaid liability details are unavailable. Track debt balances in a manual account.",
  investments:
    "Plaid holdings are unavailable. Track brokerage balances in a manual account.",
};

export function PlaidProductFallback({
  product,
}: {
  product: keyof typeof fallback;
}) {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let active = true;
    void getPlaidAdvancedCapabilities().then(
      (flags) => {
        if (active) setAvailable(flags[product]);
      },
      () => {
        if (active) setAvailable(false);
      },
    );
    return () => {
      active = false;
    };
  }, [product]);

  if (available) return null;
  return (
    <Panel role="complementary" aria-label="Manual account tracking">
      <p className="text-sm text-muted-foreground">{fallback[product]}</p>
      <Button asChild variant="outline">
        <Link href="/accounts#add-manual-account">Add a manual account</Link>
      </Button>
    </Panel>
  );
}
