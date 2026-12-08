// Synthetic records the web tests share.

/** A stable UUID for test records: id(1) is 00000000-0000-4000-8000-000000000001. */
export const id = (n) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** An AccountSummary as GET /api/v1/accounts returns it: a manual USD asset by default. */
export function accountSummary(n, name, overrides = {}) {
  return {
    id: id(n),
    name,
    currency: "USD",
    kind: "asset",
    source: "manual",
    institution: null,
    connection_id: null,
    connection_status: null,
    archived_on: null,
    ...overrides,
    balance: {
      amount: "100.00000000",
      source: "ledger",
      effective_at: null,
      observed_at: null,
      status: "fresh",
      ...overrides.balance,
    },
  };
}
