import { readAccounts } from "../accounts/account-data";
import { todayUtc } from "../accounts/account-view";
import { readFinance } from "../../../lib/finance-api";
import { TransactionActivity } from "./transaction-activity";
import {
  EditorNotice,
  HeaderActions,
  TransactionEditor,
} from "./transaction-editor";
import { TransactionFilters } from "./transaction-filters";
import {
  type Category,
  type MonthlyActivity,
  type Transaction,
  defaultMonth,
  monthOptions,
  readFilters,
  summaryQuery,
  transactionQuery,
} from "./transaction-view";
import "./transactions.css";

export const metadata = { title: "Transactions | Paisa360" };

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Archived accounts are included so older transactions still show their account.
  const [params, accounts, categories, months] = await Promise.all([
    searchParams,
    readAccounts({ includeArchived: true }),
    readFinance<Category[]>("categories"),
    readFinance<MonthlyActivity[]>("transactions/summary"),
  ]);
  const today = todayUtc();
  const filters = readFilters(params, defaultMonth(months ?? [], today));
  const [transactions, summary] = await Promise.all([
    readFinance<Transaction[]>(`transactions?${transactionQuery(filters)}`),
    readFinance<MonthlyActivity[]>(
      `transactions/summary?${summaryQuery(filters)}`,
    ),
  ]);
  const accountOptions = [...(accounts ?? [])]
    .sort((a, b) => a.name.localeCompare(b.name, "en"))
    .map(({ id, name, archived_on }) => ({
      id,
      name: archived_on ? `${name} (archived)` : name,
    }));

  const categoryList = Array.isArray(categories) ? categories : [];
  // New transactions go on active manual accounts; linked ones sync from Plaid.
  const manualAccounts = [...(accounts ?? [])]
    .filter(({ source, archived_on }) => source === "manual" && !archived_on)
    .sort((a, b) => a.name.localeCompare(b.name, "en"))
    .map(({ id, name, currency }) => ({ id, name, currency }));

  return (
    <TransactionEditor
      accounts={manualAccounts}
      categories={categoryList}
      today={today}
    >
      <div className="transactions">
        <header className="transactions-header">
          <div className="workspace-page-header">
            <h1 className="font-semibold">Transactions</h1>
            <p>Review, categorize and reconcile financial activity</p>
          </div>
          <HeaderActions />
        </header>
        <EditorNotice />

        <TransactionFilters
          filters={filters}
          months={monthOptions(months ?? [], filters.month, today)}
          accounts={accountOptions}
          categories={categoryList}
        />

        <TransactionActivity
          filters={filters}
          transactions={Array.isArray(transactions) ? transactions : null}
          summary={Array.isArray(summary) ? summary : null}
          accounts={new Map(accountOptions.map(({ id, name }) => [id, name]))}
          categories={new Map(categoryList.map(({ id, name }) => [id, name]))}
        />
      </div>
    </TransactionEditor>
  );
}
