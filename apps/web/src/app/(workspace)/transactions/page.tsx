import Link from "next/link";
import { TransactionActivity } from "./transaction-activity";
import "./transactions.css";

export const metadata = { title: "Transactions | Paisa360" };

export default function TransactionsPage() {
  return (
    <div className="transactions">
      <header className="transactions-header">
        <div className="workspace-page-header">
          <h1 className="font-semibold">Transactions</h1>
          <p>Review, categorize and reconcile financial activity</p>
        </div>
        <Link className="ui-button" href="/finance#activity">
          Manage posted transactions
        </Link>
      </header>

      <TransactionActivity />
    </div>
  );
}
