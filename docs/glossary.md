# Paisa360 glossary

Terms used in the [product requirements](requirements.md) and [architecture review](architecture/architecture-review.md).

## Accounts and ledger

| Term | Meaning in Paisa360 |
| --- | --- |
| Manual account | An account the owner creates and maintains directly in Paisa360. |
| Linked account | An account discovered through a read-only bank connection. One connection can expose multiple accounts. |
| Balance snapshot | A balance recorded at a specific time, with its currency and source. |
| Freshness | How current displayed data is, based on when the balance was observed or the source last synced successfully. |
| Pending and posted transactions | A pending transaction is provisional. A posted transaction has been recorded by the institution. Reconciliation links the two when they represent the same activity. |
| Financial ledger | The accounting record that tracks how financial activity changes balances. |
| Journal entry and posting | A journal entry groups the accounting effects of one event. Each posting is an individual debit or credit to a ledger account. |
| Double-entry accounting | A method in which total debits and credits balance. Paisa360 balances journals per currency and uses explicit FX clearing and valuation entries where needed. |
| Reconciliation | Matching related records across sources, such as a pending purchase and its posted version, so the same activity is counted once. |
| Reversal and replacement | A correction that preserves the original journal, records an offsetting entry, and adds the corrected entry. |
| Internal transfer | Money moved between tracked accounts. Transfers and credit card settlements affect balances without adding an expense. |

## Currency and financial planning

| Term | Meaning in Paisa360 |
| --- | --- |
| FX (foreign exchange) | Converting values between currencies. Paisa360 preserves original amounts and displays the rate and timestamp used for conversion. |
| USD and INR | Currency codes for the US dollar and Indian rupee. |
| Currency scale | The number of decimal places used to represent an amount in a currency. Rounding rules determine when a calculation is rounded to that scale. |
| Valuation | The monetary value of a balance or holding at a given time. A missing required FX rate leaves the valuation incomplete. |
| Budget and cash flow | A budget compares planned and actual spending. Cash flow tracks money entering and leaving accounts over a period, including expected and received income. |
| Debt avalanche | A repayment strategy that covers all minimums first and directs extra payments toward the debt with the highest effective interest rate. |
| Debt snowball | A repayment strategy that covers all minimums first and directs extra payments toward the debt with the smallest outstanding balance. |
| Negative amortization | A growing loan balance caused by unpaid interest being added to the balance when payments fall short. |
| Holding and goal | A holding is an investment position. A goal is a financial target whose progress is measured against a defined amount. |

## Bank connections and imports

| Term | Meaning in Paisa360 |
| --- | --- |
| Plaid | The planned read-only provider for supported US bank accounts. Plaid Sandbox supplies simulated bank data for integration testing. |
| Plaid Link | The browser flow where the owner selects an institution and completes consent. |
| Plaid Item | A Plaid connection to an institution that can include multiple accounts. Paisa360 associates the Item with its owner-scoped connection record. |
| Link token | A short-lived token issued through the API to initialize Plaid Link in the browser. |
| Public token | The temporary token returned to the browser after successful Link completion. The browser submits it to the API for server-side exchange. |
| Access token | The server-side credential used for Plaid requests on behalf of a connected Item. Paisa360 stores it encrypted and confines its use to authorized server processes. |
| Incremental sync and cursor | Sync retrieves changes since the last saved position. The cursor represents that position and advances atomically with the corresponding committed changes. |
| Webhook | A provider notification sent to the API. Paisa360 verifies the signature before queuing work. |
| Statement import | The flow for previewing, confirming, and deduplicating data from supported Indian CSV or PDF statements. |
| India Account Aggregator (AA) | A consent-based financial data sharing framework in India. A Paisa360 integration is future work subject to authorized partner eligibility. |

## Architecture and security

| Term | Meaning in Paisa360 |
| --- | --- |
| Modular monolith | A single backend application whose domains have explicit interfaces and ownership boundaries. |
| Port and adapter | A port is an interface the application defines for an external dependency. An adapter implements it for a specific database, bank provider, or other integration. |
| C4 | An architecture model with context, container, component, and code views. The project uses context and container diagrams. In C4, a container is an application or data store. |
| Transactional outbox | Database records for work to dispatch after commit. The application writes the change and its outbox event in the same database transaction. |
| Worker and job broker | A worker runs background tasks such as bank sync. A broker queues and delivers those tasks to workers. |
| Atomic write | A group of changes that succeeds or rolls back as a unit. |
| Idempotency | Repeating an operation with the same inputs and identity leaves the intended result unchanged, such as replaying a sync job without adding duplicate postings. |
| Trust boundary | A point where data crosses between systems or identities with different permissions, such as the browser and API or the worker and Plaid. |
| Owner scope and tenant isolation | Server-side restrictions that limit a request to its owner's data. Tenant isolation prevents another owner from reading or changing those records. |
| CSRF (cross-site request forgery) | A request triggered by another site that relies on a browser attaching an authenticated session cookie. Paisa360 requires protection on cookie-authenticated writes. |
| OpenAPI contract | The machine-readable definition of API operations, schemas, and responses used for client generation and contract tests. |

## Planning, testing, and releases

| Term | Meaning in Paisa360 |
| --- | --- |
| MVP (minimum viable product) | The first usable release, centered on manual finance tracking. |
| Functional requirement | A capability the system must provide, such as categorizing transactions or previewing an import. |
| Nonfunctional requirement (NFR) | A quality, security, or operational constraint, such as owner isolation, accessibility, or backup recovery. |
| REQ ID | A stable requirement identifier, such as `REQ-LED-001` for the ledger. |
| ADR (architecture decision record) | A record of an architecture choice, its rationale, alternatives, consequences, review status, and owner decision. |
| TC ID | A stable test-case identifier, such as `TC-BE-006` for the OpenAPI contract or `TC-SEC-001` for cross-owner isolation. |
| P0, P1, and P2 | Proposed delivery priorities in the requirements draft. P0 covers the manual MVP, P1 covers Plaid Sandbox, and P2 covers advanced finance. |
| E0, E1, E2, and E3 | Environment labels for implementation, integration, release validation, and production, respectively. E3 deployment requires owner approval. |
| Quality gate | A measurable condition that must be satisfied before a delivery stage can exit, such as passing critical tests at E2. |
| Synthetic fixture | Invented test data with known expected results, such as two fake owners and their accounts for an isolation test. |
| CI evidence | Results from a continuous integration run, tied to a revision, test case, fixture, and environment. |
| Artifact digest and immutable promotion | A digest identifies built release content. Immutable promotion deploys the same validated content to E3 using the digest recorded at E2. |
| RTO and RPO | Recovery time objective is the maximum target time to restore service. Recovery point objective is the maximum acceptable data loss measured in time. |
| WCAG 2.2 AA | Level AA of the Web Content Accessibility Guidelines version 2.2, the accessibility target in the requirements. |
