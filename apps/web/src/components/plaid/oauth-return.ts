// Banks that sign in with OAuth, such as Chase, send the owner back to /accounts/connect
// with ?oauth_state_id=... Plaid Link then resumes there, with the link token that opened
// it (PFA1-135). The token waits in local storage, as Plaid's OAuth guide does, because a
// pop-up or new tab doesn't always share session storage. It's removed once used, and
// ignored after 30 minutes.

export type PendingLink =
  | { mode: "create"; token: string }
  | { mode: "update"; token: string; connectionId: string };

export type ResumedLink = PendingLink & { receivedRedirectUri: string };

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

const KEY = "paisa360:plaid-link";
const MAX_AGE_MS = 30 * 60 * 1000;

/** The browser's local storage, or a stand-in that keeps nothing when it's blocked. */
export function browserStorage(): Storage {
  try {
    return window.localStorage;
  } catch {
    return { getItem: () => null, setItem() {}, removeItem() {} };
  }
}

/** Keep the link token Link is opening with, in case a bank sends the owner back. */
export function rememberLink(
  storage: Storage,
  pending: PendingLink,
  now = Date.now(),
) {
  try {
    storage.setItem(KEY, JSON.stringify({ ...pending, savedAt: now }));
  } catch {
    // Without storage, an OAuth bank's return can't resume Link. Plaid's pop-up still works.
  }
}

/** Forget the link token once Link finishes, either way. */
export function forgetLink(storage: Storage) {
  try {
    storage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}

/**
 * The Link to resume when this page is a bank's OAuth return, or null. Only a tab Plaid
 * didn't open resumes Link: a pop-up or new tab hands the result back to the tab that
 * opened it, so `opened` says whether this tab has an opener.
 */
export function linkToResume(
  href: string,
  storage: Storage,
  { opened, now = Date.now() }: { opened: boolean; now?: number },
): ResumedLink | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (!url.searchParams.get("oauth_state_id") || opened) return null;
  let stored: string | null;
  try {
    stored = storage.getItem(KEY);
  } catch {
    return null;
  }
  const pending = readPending(stored, now);
  return pending && { ...pending, receivedRedirectUri: href };
}

function readPending(stored: string | null, now: number): PendingLink | null {
  if (stored === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { mode, token, connectionId, savedAt } = value as Record<
    string,
    unknown
  >;
  if (
    typeof token !== "string" ||
    !token ||
    typeof savedAt !== "number" ||
    !(now - savedAt >= 0 && now - savedAt <= MAX_AGE_MS)
  ) {
    return null;
  }
  if (mode === "create") return { mode, token };
  if (mode === "update" && typeof connectionId === "string" && connectionId) {
    return { mode, token, connectionId };
  }
  return null;
}
