# FX valuation and file imports

Amounts use Decimal and retain their original USD or INR denomination. Conversions round to two decimal places with round-half-even. Report categories round each transaction once, including transactions split across categories. Net worth rounds each account conversion before totaling assets and liabilities.

Manual FX rates are directional. Supply the currency pair, decimal rate, and timezone-aware effective timestamp to `POST /api/v1/fx-rates/manual`. Report balances use the latest eligible quote at the report cutoff and show its source and timestamp. The balance line is stale when either its balance or its quote is stale. A quote becomes stale after two days. A missing quote leaves the converted value empty and the net worth incomplete. The provider interface retries transient failures once and returns the last stored eligible quote with a stale indicator when available.

Rate snapshots are identified by currency pair, effective timestamp, and source. Repeating an identical snapshot is idempotent. Recording a different value for the same identity returns a conflict. New manual and imported transactions retain the available quote in their journal entry. Transactions without a saved reference use the latest quote effective on their transaction date, so adding a backdated quote can change those legacy or previously unpriced results.

Both import APIs require an authenticated owner. Preview parses the submitted content and returns a fingerprint, parsed rows, and any row-level errors without creating financial records. Confirmation resubmits the content and fingerprint. A successfully repeated confirmation returns zero imported rows.

| Import | Request fields | Supported layout |
| --- | --- | --- |
| Statement | `account_id`, `filename`, `csv_text` | UTF-8 CSV with `date,amount,currency,kind,merchant` headers. Use ISO dates, positive decimal amounts, and `income` or `expense` for kind. The account must be open and use the row currency. Duplicate detection uses file content per account. |
| Education loan | `debt_id`, `filename`, and either `csv_text` or `pdf_base64` | CSV with `due_date,currency,emi,principal,interest` headers or a text PDF with those same whitespace-separated columns. End with a `TOTAL` row. Dates must be in ascending order, EMI must equal principal plus interest, and column totals must match. Duplicate detection uses canonical repayment rows per loan. |

Statement endpoints are under `/api/v1/statement-imports` and loan endpoints are under `/api/v1/loan-schedule-imports`. Both expose `POST /preview` and `POST /confirm`. Uploads are limited to 256,000 bytes. Loan PDFs are limited to 20 pages and require selectable text in the supported layout. The preview identifies all extracted fields for review, and confirmation requires `pdf_values_reviewed: true`. Confirmed repayment schedules retain their original currency and do not create debt payments.

`GET /api/v1/debts` lists the owner's stored debts (`id`, `name`, `currency`) so a schedule can be attached to one. The API can't create debts yet, so the list is empty until debt records are added by other means.

On the **Documents** page (`/imports`), choose **Bank statement** or **Loan repayment schedule**, then the destination and the file. Statements import only into active manual accounts; linked accounts sync from Plaid. The browser checks the file type and the 256 KB limit, then the page asks the API for a preview: the rows it read, each row error with its line number, and whether the same file was already imported. **Confirm import** stays unavailable until the preview has rows, no errors and isn't a repeat, and, for a PDF, until you tick that you compared every value with the PDF. The API parses the file again on confirmation and rejects it if it changed. Nothing is saved before you confirm. After a statement import, **View transactions** opens the Transactions page filtered to that account.
