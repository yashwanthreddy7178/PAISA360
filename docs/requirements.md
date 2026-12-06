# Paisa360 requirements

Review draft for [PFA1-16](https://yashwanth91007178.atlassian.net/browse/PFA1-16). Owner acceptance is pending.

Paisa360 gives one private owner a consolidated view of US and Indian finances in USD and INR. Resource ownership must be enforced from the first release so later users can be isolated. The delivery order is foundation, manual finance MVP, Plaid Sandbox, advanced finance, production hardening, and optional AI. [Product requirements and roadmap](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=557057)

## Functional requirements

Delivery priorities are proposed for owner review. P0 covers the manual MVP, P1 covers Plaid Sandbox, and P2 covers advanced finance. A requirement can span phases when a later phase extends its acceptance criteria.

| ID | Priority | Requirement and acceptance check |
| --- | --- | --- |
| REQ-ACC-001 | P0 manual, P1 linked | Create and view manual accounts in P0 and display linked accounts in P1. Show the balance, currency, source, and freshness for each account. |
| REQ-TXN-001 | P0 manual, P1 sync, P2 statement import | Record and categorize manual transactions. When an import or sync becomes available, replaying the same input adds zero duplicates. A pending transaction reconciled to a posted transaction appears once in posted totals. |
| REQ-LED-001 | P0 | Post balanced double-entry journals per currency, with explicit FX clearing and valuation entries when needed. Reject unbalanced journals without persisting partial postings. Transfers and credit card settlements leave expense totals unchanged. |
| REQ-FX-001 | P0 | Keep original USD and INR amounts. Show the rate and its timestamp for converted values and verify currency rounding with decimal fixtures. A missing rate marks the valuation incomplete. |
| REQ-DEBT-001 | P2 | Compare avalanche and snowball repayment schedules. Both satisfy all minimums before allocating extra payments. A negative-amortization fixture produces a warning and omits a payoff date when payoff cannot be projected. |
| REQ-BANK-001 | P1 | Link a supported US account in Plaid Sandbox with read-only access. Import balances and transactions, verify that replay produces zero duplicates, and verify that disconnect stops subsequent sync. |
| REQ-BUD-001 | P0 | Compare planned and actual spending and expected and received income for the selected period. Verify each total against a synthetic ledger with an internal transfer and fixtures at the period boundaries. |
| REQ-IMP-001 | P2 | Preview supported Indian CSV and PDF statements before confirmation. Preview creates zero ledger postings. Confirmation reports rejected and duplicate rows. Reimporting the same statement creates zero additional postings. |
| REQ-INV-001 | P2 | Track holdings, valuations, and goal progress. For a fixture with known holdings, prices, and a goal target, verify the valuation and progress against fixed expected results and show the valuation date. |

[Backend and API engineering specification](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=327703) · [QA strategy and test ID catalog](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=557094)

## Nonfunctional requirements

P0 gates apply as soon as their surfaces exist. Production gates require E2 evidence before E3 approval.

| ID | Priority | Quality gate and evidence |
| --- | --- | --- |
| REQ-NFR-001 | P0 | Require authenticated sessions and enforce resource ownership server-side. Cross-owner read and write fixtures return zero protected records and cause zero state changes. Verify secure session cookies and CSRF protection on cookie-authenticated writes. |
| REQ-NFR-002 | P0 | Verify that a financial correction preserves the original journal and records linked reversal and replacement entries. Audit evidence identifies the actor, time, and affected record. |
| REQ-NFR-003 | P0 | Target WCAG 2.2 AA for in-scope journeys. Record automated scan results with zero unresolved AA violations and manually verify keyboard operation, focus order, and accessible names on those journeys. |
| REQ-NFR-004 | P0 | Run synthetic fixtures in E0–E2. Secret scanning and log-redaction tests must report zero raw secrets. Verify provider token redaction with a synthetic token. |
| REQ-NFR-005 | P0 | Validate the versioned OpenAPI contract and generated client with valid and invalid synthetic fixtures. Breaking schema drift must fail CI. Track as TC-BE-006. |
| REQ-NFR-006 | Production gate | Promote the validated Heroku backend image by identical digest. For Vercel, record the approved Git SHA and both deployment IDs, verify the staged production build from that SHA, and assign the production domain only after approval. Require recorded owner approval before production deployment. |
| REQ-NFR-007 | Production gate | Restore a backup to an isolated environment and verify account counts and ledger reconciliation totals against the synthetic backup manifest. Record restore duration and backup age against owner-approved recovery targets. |
| REQ-NFR-008 | E2 gate | Critical tests pass, regressions have CI evidence, and security findings have a recorded review. Proposed QA coverage targets are 95% branch for financial modules, 85% line for backend, and 80% line for frontend business logic. |

[QA strategy and test ID catalog](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=557094) · [Security, privacy, and production readiness](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=163893)

## Scope boundaries

Payment initiation, bank credential collection, automated trading, automated financial advice, and unapproved paid services are out of scope. India Account Aggregator access is future work contingent on authorized partner eligibility. [Product requirements and roadmap](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=557057)

## Owner review and open questions

Yashwanth, the Jira assignee, is the proposed reviewer. Record the reviewer, date, approval decision, and any accepted exceptions on PFA1-16. Resolve or explicitly defer each open question with an owner and follow-up ticket.

1. Approve the proposed delivery priorities, including USD/INR conversion and budgeting in the manual MVP.
2. Choose the FX rate source, date and fallback rules, and maximum rate age for displaying a current valuation.
3. Identify the first supported Indian statement formats and the criteria for approving Plaid production access.
4. Set performance targets for dashboard load and imports, including fixture size, concurrency, percentile, and measurement environment.
5. Set backup recovery time and recovery point objectives and confirm the proposed coverage gates.

## Verification status

TC-BE-006 is defined as the OpenAPI contract check in the backend specification. Add it to the core QA catalog and link the synthetic CI run from PFA1-16 once the contract suite exists. The repository currently has no application, contract test suite, or CI workflow. Test execution and CI evidence are pending implementation under PFA1-104. Record the test ID, Jira key, commit, environment, fixture, expected and actual results, pass/fail status, artifact link, and any defect. [Backend specification](https://yashwanth91007178.atlassian.net/wiki/pages/viewpage.action?pageId=327703) · [PFA1-104](https://yashwanth91007178.atlassian.net/browse/PFA1-104)
