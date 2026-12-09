"use client";

import { useRef, useState } from "react";
import { PlaidLinkSession } from "../../../../components/plaid/link-session";
import { Button } from "@/components/ui/button";
import { createLinkToken, exchangePublicToken } from "./plaid-actions";
import { PlaidConnections } from "./plaid-connections";

type State =
  | { step: "idle"; message?: string; error?: boolean }
  | { step: "starting" }
  | { step: "link"; token: string }
  | { step: "exchanging" }
  | { step: "retry" }
  | { step: "connected" };

const muted = "text-sm text-muted-foreground";
const failed = "text-sm font-semibold text-destructive";

export function PlaidConnect() {
  const [state, setState] = useState<State>({ step: "idle" });
  const pendingPublicToken = useRef<string | null>(null);

  function showError(message: string) {
    setState({ step: "idle", message, error: true });
  }

  async function start() {
    pendingPublicToken.current = null;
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

  async function finish(publicToken: string) {
    pendingPublicToken.current = publicToken;
    setState({ step: "exchanging" });
    try {
      const result = await exchangePublicToken(publicToken);
      if (!result.ok && result.reason === "unavailable") {
        setState({ step: "retry" });
        return;
      }
      pendingPublicToken.current = null;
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

  const busy = ["starting", "link", "exchanging"].includes(state.step);
  return (
    <>
      {state.step === "link" && (
        <PlaidLinkSession
          token={state.token}
          completion={{ mode: "create", onSuccess: finish }}
          onExit={(failed) => {
            if (failed) showError("Plaid Link could not finish. Try again.");
            else setState({ step: "idle", message: "Connection cancelled." });
          }}
        />
      )}
      {state.step === "retry" ? (
        <>
          <p role="alert" className="text-sm font-semibold text-destructive">
            The connection could not be confirmed. Retry saving or start again.
          </p>
          <Button
            onClick={() => {
              if (pendingPublicToken.current)
                void finish(pendingPublicToken.current);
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
