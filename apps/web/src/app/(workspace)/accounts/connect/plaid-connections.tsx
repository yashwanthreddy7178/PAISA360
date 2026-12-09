"use client";

import { useEffect, useState } from "react";
import { PlaidLinkSession } from "../../../../components/plaid/link-session";
import { useResumedLink } from "../../../../components/plaid/use-resumed-link";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  completePlaidRepair,
  createRepairToken,
  disconnectPlaidConnection,
  listPlaidConnections,
  type PlaidConnection,
} from "./plaid-actions";

const statusLabel = {
  connected: "Connected",
  repair_required: "Repair required",
  disconnected: "Disconnected",
};

export function PlaidConnections() {
  const [connections, setConnections] = useState<PlaidConnection[] | null>(
    null,
  );
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const [repair, setRepair] = useState<{
    id: string;
    token: string;
    receivedRedirectUri?: string;
  }>();

  // Back from an OAuth bank during a repair: resume the Link that sent the owner there.
  const resumed = useResumedLink();
  const activeRepair =
    repair ??
    (resumed?.mode === "update"
      ? {
          id: resumed.connectionId,
          token: resumed.token,
          receivedRedirectUri: resumed.receivedRedirectUri,
        }
      : undefined);

  useEffect(() => {
    let active = true;
    void listPlaidConnections()
      .then((result) => {
        if (!active) return;
        if (result.ok) setConnections(result.data);
        else
          setMessage({
            text: "Plaid connections are unavailable.",
            error: true,
          });
      })
      .catch(() => {
        if (active)
          setMessage({
            text: "Plaid connections are unavailable.",
            error: true,
          });
      });
    return () => {
      active = false;
    };
  }, []);

  async function startRepair(id: string) {
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await createRepairToken(id);
      if (result.ok) {
        setRepair({ id, token: result.data });
        return;
      }
    } catch {
      // The same recovery message covers request and provider failures.
    }
    setBusy(false);
    setMessage({ text: "Repair could not start. Try again.", error: true });
  }

  async function changeConnection(
    id: string,
    operation: "repair" | "disconnect",
  ) {
    setRepair(undefined);
    setBusy(true);
    setMessage(undefined);
    try {
      const result =
        operation === "repair"
          ? await completePlaidRepair(id)
          : await disconnectPlaidConnection(id);
      if (result.ok) {
        const refreshed = await listPlaidConnections().catch(() => null);
        if (refreshed?.ok) setConnections(refreshed.data);
        else
          setConnections(
            (rows) =>
              rows?.map((row) =>
                row.connection_id === id
                  ? {
                      ...row,
                      status:
                        operation === "disconnect"
                          ? "disconnected"
                          : "connected",
                      consent_expires_at: null,
                    }
                  : row,
              ) ?? null,
          );
        setMessage({
          text:
            operation === "repair"
              ? "Connection repaired."
              : "Connection disconnected.",
        });
        return;
      }
    } catch {
      // The operation can be retried from the connection list.
    } finally {
      setBusy(false);
    }
    setMessage({
      text:
        operation === "repair"
          ? "Repair could not be confirmed. Try again."
          : "Disconnect could not be confirmed. Try again.",
      error: true,
    });
  }

  return (
    <div className="grid w-full gap-3">
      <h3 className="font-semibold">Plaid connections</h3>
      {activeRepair && (
        <PlaidLinkSession
          token={activeRepair.token}
          receivedRedirectUri={activeRepair.receivedRedirectUri}
          completion={{
            mode: "update",
            connectionId: activeRepair.id,
            onSuccess: () => void changeConnection(activeRepair.id, "repair"),
          }}
          onExit={(failed) => {
            setRepair(undefined);
            setBusy(false);
            setMessage({
              text: failed
                ? "Plaid Link could not finish repair. Try again."
                : "Repair cancelled.",
              error: failed,
            });
          }}
        />
      )}
      {connections === null && !message && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading connections…
        </p>
      )}
      {connections?.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No Plaid connections yet.
        </p>
      )}
      {connections && connections.length > 0 && (
        <ul className="grid gap-3">
          {connections.map((connection) => (
            <li key={connection.connection_id} className="grid gap-1">
              <strong>{connection.institution}</strong>
              <p className="text-sm text-muted-foreground">
                {statusLabel[connection.status]}
              </p>
              {connection.status !== "disconnected" && (
                <>
                  <p className="text-sm text-muted-foreground">
                    {connection.consent_expires_at
                      ? `Consent expiry: ${new Date(connection.consent_expires_at).toLocaleDateString()}`
                      : "Consent expiry was not reported."}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    <Button
                      disabled={busy || activeRepair !== undefined}
                      onClick={() => void startRepair(connection.connection_id)}
                    >
                      Repair
                    </Button>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          variant="destructive"
                          disabled={busy || activeRepair !== undefined}
                        >
                          Disconnect
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>
                            Disconnect {connection.institution}?
                          </AlertDialogTitle>
                          <AlertDialogDescription>
                            Imported records will be kept. If the connection
                            stopped working, choose Repair instead: linking this
                            bank again later counts as a new connection toward
                            your Plaid plan&apos;s limit.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction
                            variant="destructive"
                            onClick={() =>
                              void changeConnection(
                                connection.connection_id,
                                "disconnect",
                              )
                            }
                          >
                            Disconnect
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {message && (
        <p
          role={message.error ? "alert" : "status"}
          className={
            message.error
              ? "text-sm font-semibold text-destructive"
              : "text-sm text-muted-foreground"
          }
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
