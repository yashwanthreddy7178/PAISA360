"use client";

import { useRef, useState } from "react";
import {
  PlaidLinkSession,
  type LinkedBank,
} from "../../../../components/plaid/link-session";
import { useResumedLink } from "../../../../components/plaid/use-resumed-link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { createLinkToken, exchangePublicToken } from "./plaid-actions";
import { PlaidConnections } from "./plaid-connections";

type State =
  | { step: "idle"; message?: string; error?: boolean }
  | { step: "starting" }
  | { step: "link"; token: string }
  | { step: "exchanging" }
  | { step: "retry" }
  // The owner already has an active connection to this bank (PFA1-135).
  | { step: "duplicate"; bank: string }
  | { step: "connected" };

const muted = "text-sm text-muted-foreground";
const failed = "text-sm font-semibold text-destructive";

export function PlaidConnect() {
  const [state, setState] = useState<State>({ step: "idle" });
  // The token Link returned, kept until it's saved or the owner declines to save it.
  const pending = useRef<{
    publicToken: string;
    bank: LinkedBank;
    linkAgain: boolean;
  } | null>(null);

  // Back from an OAuth bank, such as Chase: resume the Link that sent the owner there.
  const resumed = useResumedLink();
  const link =
    state.step === "link"
      ? state
      : state.step === "idle" && resumed?.mode === "create"
        ? resumed
        : null;

  function showError(message: string) {
    setState({ step: "idle", message, error: true });
  }

  async function start() {
    pending.current = null;
    setState({ step: "starting" });
    try {
      const result = await createLinkToken();
      if (result.ok) setState({ step: "link", token: result.data });
      else if (result.reason === "session") {
        showError("Your session expired. Sign in to connect an account.");
      } else {
        showError(
          "Plaid Link is unavailable. Try again or add an account manually.",
        );
      }
    } catch {
      showError(
        "Plaid Link is unavailable. Try again or add an account manually.",
      );
    }
  }

  async function finish(
    publicToken: string,
    bank: LinkedBank,
    linkAgain = false,
  ) {
    pending.current = { publicToken, bank, linkAgain };
    setState({ step: "exchanging" });
    try {
      const result = await exchangePublicToken(publicToken, {
        institutionId: bank.institutionId,
        linkAgain,
      });
      if (!result.ok && result.reason === "unavailable") {
        setState({ step: "retry" });
        return;
      }
      if (!result.ok && result.reason === "exists") {
        // Nothing is saved, so no Plaid Item is used, unless the owner connects it anyway.
        setState({ step: "duplicate", bank: bank.name || "This bank" });
        return;
      }
      pending.current = null;
      if (result.ok) setState({ step: "connected" });
      else if (result.reason === "session") {
        showError("Your session expired. Sign in to connect an account.");
      } else {
        showError("The connection could not be saved. Start Plaid Link again.");
      }
    } catch {
      setState({ step: "retry" });
    }
  }

  const busy = link !== null || ["starting", "exchanging"].includes(state.step);
  return (
    <>
      {link && (
        <PlaidLinkSession
          token={link.token}
          receivedRedirectUri={
            "receivedRedirectUri" in link ? link.receivedRedirectUri : undefined
          }
          completion={{ mode: "create", onSuccess: finish }}
          onExit={(failed) => {
            if (failed) showError("Plaid Link could not finish. Try again.");
            else setState({ step: "idle", message: "Connection cancelled." });
          }}
        />
      )}
      {state.step === "duplicate" ? (
        <>
          <Alert>
            <AlertTitle>{state.bank} is already connected</AlertTitle>
            <AlertDescription>
              If that connection stopped working, choose Repair on it below
              instead. Connecting again adds a second connection to the same
              bank, and each connection counts toward your Plaid plan&apos;s
              limit. Some banks, such as Chase, also end the older connection.
            </AlertDescription>
          </Alert>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => {
                pending.current = null;
                setState({
                  step: "idle",
                  message: "Nothing was connected.",
                });
              }}
            >
              Don&apos;t connect
            </Button>
            <Button
              onClick={() => {
                const saved = pending.current;
                if (saved) void finish(saved.publicToken, saved.bank, true);
              }}
            >
              Connect anyway
            </Button>
          </div>
        </>
      ) : state.step === "retry" ? (
        <>
          <p role="alert" className="text-sm font-semibold text-destructive">
            The connection could not be confirmed. Retry saving, which
            doesn&apos;t use another Plaid connection, or start again.
          </p>
          <Button
            onClick={() => {
              const saved = pending.current;
              if (saved)
                void finish(saved.publicToken, saved.bank, saved.linkAgain);
            }}
          >
            Retry saving
          </Button>
          <Button variant="outline" onClick={start}>
            Start again
          </Button>
        </>
      ) : state.step === "connected" ? (
        <p role="status" className="text-sm text-muted-foreground">
          Connection saved. Account import is pending.
        </p>
      ) : (
        <>
          <Button disabled={busy} onClick={start}>
            Continue with Plaid
          </Button>
          <p className="text-sm text-muted-foreground">
            Each bank you link counts toward your Plaid plan&apos;s limit. If a
            bank listed below stopped working, choose Repair on it instead of
            linking it again.
          </p>
          {state.step === "idle" && state.message && (
            <p
              role={state.error ? "alert" : "status"}
              className={state.error ? failed : muted}
            >
              {state.message}
            </p>
          )}
          {busy && (
            <p role="status" className="text-sm text-muted-foreground">
              {state.step === "exchanging"
                ? "Saving your connection…"
                : "Opening Plaid Link…"}
            </p>
          )}
        </>
      )}
      <PlaidConnections
        key={state.step === "connected" ? "connected" : "initial"}
      />
    </>
  );
}
