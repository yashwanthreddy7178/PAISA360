"use client";

import { useEffect, useState } from "react";
import { PlaidLinkSession } from "../../../../components/plaid/link-session";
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
import styles from "./connect.module.css";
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
  const [repair, setRepair] = useState<{ id: string; token: string }>();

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
    <div className={styles.connections}>
      <h3>Plaid connections</h3>
      {repair && (
        <PlaidLinkSession
          token={repair.token}
          completion={{
            mode: "update",
            onSuccess: () => void changeConnection(repair.id, "repair"),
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
        <p role="status">Loading connections…</p>
      )}
      {connections?.length === 0 && <p>No Plaid connections yet.</p>}
      {connections && connections.length > 0 && (
        <ul className={styles.connectionList}>
          {connections.map((connection) => (
            <li key={connection.connection_id}>
              <strong>{connection.institution}</strong>
              <p>{statusLabel[connection.status]}</p>
              {connection.status !== "disconnected" && (
                <>
                  <p>
                    {connection.consent_expires_at
                      ? `Consent expiry: ${new Date(connection.consent_expires_at).toLocaleDateString()}`
                      : "Consent expiry was not reported."}
                  </p>
                  <div className={styles.connectionActions}>
                    <Button
                      disabled={busy}
                      onClick={() => void startRepair(connection.connection_id)}
                    >
                      Repair
                    </Button>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="destructive" disabled={busy}>
                          Disconnect
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>
                            Disconnect {connection.institution}?
                          </AlertDialogTitle>
                          <AlertDialogDescription>
                            Imported records will be kept.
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
        <p role={message.error ? "alert" : "status"}>{message.text}</p>
      )}
    </div>
  );
}
