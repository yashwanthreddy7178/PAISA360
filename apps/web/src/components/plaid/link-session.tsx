"use client";

import { useEffect, useRef } from "react";
import { usePlaidLink } from "react-plaid-link";

type Completion =
  | { mode: "create"; onSuccess: (publicToken: string) => void }
  | { mode: "update"; onSuccess: () => void };

type Props = {
  token: string;
  completion: Completion;
  onExit: (failed: boolean) => void;
};

export function PlaidLinkSession({ token, completion, onExit }: Props) {
  const opened = useRef(false);
  const finished = useRef(false);
  const { ready, open, error } = usePlaidLink({
    token,
    onSuccess(publicToken) {
      if (finished.current) return;
      finished.current = true;
      if (completion.mode === "update") completion.onSuccess();
      else if (publicToken) completion.onSuccess(publicToken);
      else onExit(true);
    },
    onExit(error) {
      if (finished.current) return;
      finished.current = true;
      onExit(Boolean(error));
    },
  });

  useEffect(() => {
    if (finished.current) return;
    if (error) {
      finished.current = true;
      onExit(true);
    } else if (ready && !opened.current) {
      opened.current = true;
      try {
        open();
      } catch {
        finished.current = true;
        onExit(true);
      }
    }
  }, [error, onExit, open, ready]);

  return null;
}
