"use client";

import { useEffect, useRef } from "react";
import { usePlaidLink } from "react-plaid-link";
import { browserStorage, forgetLink, rememberLink } from "./oauth-return";

/** The bank Link connected, from its onSuccess metadata. */
export type LinkedBank = { institutionId?: string; name?: string };

type Completion =
  | {
      mode: "create";
      onSuccess: (publicToken: string, bank: LinkedBank) => void;
    }
  | { mode: "update"; connectionId: string; onSuccess: () => void };

type Props = {
  token: string;
  completion: Completion;
  onExit: (failed: boolean) => void;
  /** The page's address after an OAuth bank sent the owner back, to resume Link. */
  receivedRedirectUri?: string;
};

export function PlaidLinkSession({
  token,
  completion,
  onExit,
  receivedRedirectUri,
}: Props) {
  const opened = useRef(false);
  const finished = useRef(false);

  function finish() {
    finished.current = true;
    endLink(receivedRedirectUri);
  }

  const { ready, open, error } = usePlaidLink({
    token,
    receivedRedirectUri,
    onSuccess(publicToken, metadata) {
      if (finished.current) return;
      finish();
      if (completion.mode === "update") completion.onSuccess();
      else if (publicToken) {
        completion.onSuccess(publicToken, {
          institutionId: metadata.institution?.institution_id,
          name: metadata.institution?.name,
        });
      } else onExit(true);
    },
    onExit(error) {
      if (finished.current) return;
      finish();
      onExit(Boolean(error));
    },
  });

  useEffect(() => {
    if (finished.current) return;
    if (error) {
      finished.current = true;
      endLink(receivedRedirectUri);
      onExit(true);
    } else if (ready && !opened.current) {
      opened.current = true;
      // An OAuth bank may send the owner back to this page, where Link resumes.
      rememberLink(
        browserStorage(),
        completion.mode === "update"
          ? { mode: "update", token, connectionId: completion.connectionId }
          : { mode: "create", token },
      );
      try {
        open();
      } catch {
        finished.current = true;
        endLink(receivedRedirectUri);
        onExit(true);
      }
    }
  }, [completion, error, onExit, open, ready, receivedRedirectUri, token]);

  return null;
}

// Link is done, either way: forget its token, and drop ?oauth_state_id so reloading the
// page doesn't resume a finished Link.
function endLink(receivedRedirectUri: string | undefined) {
  forgetLink(browserStorage());
  if (receivedRedirectUri) {
    window.history.replaceState(null, "", window.location.pathname);
  }
}
