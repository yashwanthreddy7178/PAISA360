import assert from "node:assert/strict";
import { test } from "node:test";
import {
  forgetLink,
  linkToResume,
  rememberLink,
} from "../../apps/web/src/components/plaid/oauth-return.ts";

// PFA1-135: an OAuth bank sends the owner back to /accounts/connect, where Plaid Link
// resumes with the link token that opened it. Tokens here are synthetic.
const PAGE = "https://web.example.test/accounts/connect";
const RETURN = `${PAGE}?oauth_state_id=synthetic-state`;
const NOW = 1_800_000_000_000;

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
    size: () => values.size,
  };
}

test("PFA1-135 a bank's return resumes the Link that sent the owner there", () => {
  const storage = memoryStorage();
  rememberLink(storage, { mode: "create", token: "link-synthetic-1" }, NOW);
  assert.deepEqual(linkToResume(RETURN, storage, { opened: false, now: NOW }), {
    mode: "create",
    token: "link-synthetic-1",
    receivedRedirectUri: RETURN,
  });

  rememberLink(
    storage,
    { mode: "update", token: "link-synthetic-2", connectionId: "connection-1" },
    NOW,
  );
  assert.deepEqual(linkToResume(RETURN, storage, { opened: false, now: NOW }), {
    mode: "update",
    token: "link-synthetic-2",
    connectionId: "connection-1",
    receivedRedirectUri: RETURN,
  });
});

test("PFA1-135 Link resumes only on a bank's return, in the tab that opened it", () => {
  const storage = memoryStorage();
  rememberLink(storage, { mode: "create", token: "link-synthetic" }, NOW);
  // An ordinary visit to the page.
  assert.equal(linkToResume(PAGE, storage, { opened: false, now: NOW }), null);
  // Plaid's pop-up or new tab: the tab that opened it finishes the connection.
  assert.equal(linkToResume(RETURN, storage, { opened: true, now: NOW }), null);
  assert.equal(
    linkToResume("not a URL", storage, { opened: false, now: NOW }),
    null,
  );
});

test("PFA1-135 a finished, stale or damaged link token isn't resumed", () => {
  const storage = memoryStorage();
  rememberLink(storage, { mode: "create", token: "link-synthetic" }, NOW);
  forgetLink(storage);
  assert.equal(storage.size(), 0);
  assert.equal(
    linkToResume(RETURN, storage, { opened: false, now: NOW }),
    null,
  );

  rememberLink(storage, { mode: "create", token: "link-synthetic" }, NOW);
  const later = NOW + 31 * 60 * 1000;
  assert.equal(
    linkToResume(RETURN, storage, { opened: false, now: later }),
    null,
  );

  for (const damaged of [
    "not JSON",
    "null",
    JSON.stringify({ mode: "create", token: "", savedAt: NOW }),
    JSON.stringify({ mode: "update", token: "link-synthetic", savedAt: NOW }),
    JSON.stringify({ mode: "other", token: "link-synthetic", savedAt: NOW }),
    JSON.stringify({ mode: "create", token: "link-synthetic" }),
  ]) {
    storage.setItem("paisa360:plaid-link", damaged);
    assert.equal(
      linkToResume(RETURN, storage, { opened: false, now: NOW }),
      null,
      damaged,
    );
  }
});

test("PFA1-135 blocked storage never stops Link", () => {
  const blocked = {
    getItem() {
      throw new Error("SecurityError");
    },
    setItem() {
      throw new Error("QuotaExceededError");
    },
    removeItem() {
      throw new Error("SecurityError");
    },
  };
  rememberLink(blocked, { mode: "create", token: "link-synthetic" }, NOW);
  forgetLink(blocked);
  assert.equal(
    linkToResume(RETURN, blocked, { opened: false, now: NOW }),
    null,
  );
});
