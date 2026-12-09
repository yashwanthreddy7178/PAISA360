"use client";

import { useMemo, useSyncExternalStore } from "react";
import { browserStorage, linkToResume, type ResumedLink } from "./oauth-return";

// The address and storage are read on each render; nothing needs to subscribe.
const subscribe = () => () => undefined;

// A string, so React sees the same value until the address or the stored token changes.
function snapshot() {
  const resumed = linkToResume(window.location.href, browserStorage(), {
    opened: window.opener !== null,
  });
  return resumed && JSON.stringify(resumed);
}

/**
 * The Plaid Link to resume after an OAuth bank sent the owner back to this page, or null.
 * Always null while the server renders, so the page hydrates without a mismatch.
 */
export function useResumedLink(): ResumedLink | null {
  const value = useSyncExternalStore(subscribe, snapshot, () => null);
  return useMemo(
    () => (value ? (JSON.parse(value) as ResumedLink) : null),
    [value],
  );
}
