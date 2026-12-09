# Plaid plan

## Goal

Check our existing Plaid integration in a personal finance app (Paisa360) for optimizations and for preventing duplicate Items, so the owner's free Trial plan (10 Items) is not used up. (workflow_id: wf_913375b059513793)

## Scope

- Products, confirmed by the owner on 2026-12-09:
  - **Transactions**, in `products`: spending, cash flow and net worth. Displayed balances come free from `/accounts/get` (SELECT-005).
  - **Investments** and **Liabilities**, in `additional_consented_products`: consented when a bank is linked, not fetched or billed until their endpoints are called, and no bank is hidden for lacking them (SELECT-005, INV-015, LIAB-007, CONV-011).
- Rejected:
  - Assets: a point-in-time report for lenders, not a PFM feed (SELECT-001).
  - Balance: `/accounts/balance/get` is billed per call; display balances are free (BAL-001/002).
  - Enrich: only for transaction data from outside Plaid (SELECT-006).
  - Recurring Transactions: an add-later candidate for the Bills page (TXN-016); the 730 days of history already requested covers its 180-day need (TXN-017).
- Platform: Next.js 16 with react-plaid-link in `apps/web`; FastAPI with plaid-python 47 in `apps/api`.
- Environments: E0 and E2 use Plaid Sandbox. E3 uses Plaid Production through the Trial plan, only after the go-live checklist in `docs/hosted-environments.md`.

## Human tasks

| Task | Why it matters | Where | State |
|------|----------------|-------|-------|
| Register E3's redirect URI, `https://<E3 web origin>/accounts/connect`, once E3 has a web origin | Without it, OAuth banks such as Chase fail in E3 (OAUTH-001) | [Dashboard → Developers → API → Allowed redirect URIs](https://dashboard.plaid.com/developers/api) | not_applicable until E3 exists; go-live step 11 |
| Optionally delete the Dashboard webhook `http://localhost:3000/accounts/connect` subscribed to Sandbox Transfer events | Paisa360 uses no Transfer, and its Item webhooks are set per Link token (WEBHOOK-002), so this entry does nothing | [Dashboard → Developers → Webhooks](https://dashboard.plaid.com/developers/webhooks) | needs_human (optional) |
| Test an OAuth bank in E2 with **Platypus OAuth Bank**, including returning from the bank | The OAuth return can't be driven in a browser from the tests (OAUTH-003, WEB-022) | E2 web app, Accounts > Connect account | needs_human |

Verified with `dashboard_get_state` on 2026-12-09:

- Production and Sandbox are authorized, and US Production includes transactions, investments, liabilities and recurring_transactions.
- Redirect URIs are registered for E2 (`https://paisa360-e2.vercel.app/accounts/connect`) and `http://localhost:3000/accounts/connect`.

## Implementation checklist

- [x] One Plaid client that picks Sandbox or Production from settings (GUIDE-004, WEB-005): `apps/api/src/paisa360_api/modules/plaid/client.py`
- [x] Duplicate guard before the exchange: an active connection to the same institution returns `409 PLAID_ITEM_EXISTS`, and `link_again` overrides it (ITEM-001, ITEM-011): `modules/plaid/exchange.py`, `modules/plaid/link.py`
- [x] Connect page prompt: Repair, Connect anyway, or Don't connect, warning that some banks displace the older Item (ITEM-012)
- [x] New Link tokens: `transactions.days_requested = 730` (TXN-009) and `additional_consented_products = [investments, liabilities]` (INV-015, LIAB-007)
- [x] Update mode for repairs, with `redirect_uri` on every Link token (ITEM-003, OAUTH-005)
- [x] OAuth return: same link token from local storage, plus `receivedRedirectUri`, opening on ready (OAUTH-003/004, WEB-004, WEB-022)
- [x] Transactions sync: 500 per page, persist only after `has_more` is false, restart on mutation, apply removed transactions, triggered by `SYNC_UPDATES_AVAILABLE` (TXN-002/003/004/007/011)
- [x] Disconnect calls `/item/remove` (ITEM-005)
- [ ] Optional: store Link's `link_session_id` from onSuccess and onExit for Plaid support (WEB-003, CONV-015)
- [ ] Optional: fetch the Link token when the connect page loads, to open Link faster (WEB-001, CONV-003)

## Acceptance

- Round 1 (2026-12-09): FAIL on CHECK-009 only, because two human tasks are open: the E2 Platypus OAuth Bank test, and the optional Dashboard webhook cleanup. The other 14 items passed. That includes a live Plaid Sandbox run with three personas (user_good and user_transactions_dynamic at First Platypus Bank, user_good at Tartan Bank): the duplicate was refused without an exchange, accounts and transactions were imported for each, and the Sandbox Items were removed afterwards.
- [PFA1-135](https://yashwanth91007178.atlassian.net/browse/PFA1-135) remains In Progress. Its acceptance still includes the E2 OAuth return and one real-bank check during the separately approved E3 go-live. See the [hosted runbook](docs/hosted-environments.md#plaid-in-e3).

## Maintenance

This integration is maintained with the Plaid MCP, and this file is its durable state. Agents working in this repository: consult build_guidance before modifying any Plaid-touching code, and re-run build_check_acceptance before reporting such a change as working. The acceptance above applies only to the code as it was verified; later changes invalidate it.

## How to test

### Link a bank (E2, Sandbox)

1. Open the E2 web app and sign in. Go to **Accounts > Connect account**.
2. Choose **Continue with Plaid**, pick **First Platypus Bank**, and sign in with `user_good` / `pass_good`.
3. Expected: "Connection saved. Account import is pending." The accounts appear within about a minute.

### Duplicate guard

1. Repeat the steps above with First Platypus Bank, or sign in with `user_transactions_dynamic` / `pass_good` there.
2. Expected: "First Platypus Bank is already connected", with **Don't connect** and **Connect anyway**. **Don't connect** saves nothing and uses no Item.

### OAuth bank

1. Choose **Continue with Plaid** and pick **Platypus OAuth Bank**, with any Sandbox credentials.
2. Expected: the bank opens in a pop-up, or a new tab on a phone, and the connection is saved when you finish.

## Decisions made

- Stack: Transactions, with Investments and Liabilities consented for later. Confirmed by the owner, 2026-12-09.
- Duplicate guard: match on institution, and ask before linking again instead of refusing outright, so a genuine second login stays possible. Chosen in response to the owner's request to protect the Trial's 10 Items.
- Link token storage across the OAuth return: local storage, removed after use and ignored after 30 minutes (OAUTH-004).

## Open questions

- None.
