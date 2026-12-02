import Link from "next/link";
import { Accounts } from "./accounts";
import "./accounts.css";

export const metadata = { title: "Accounts | Paisa360" };

export default function AccountsPage() {
  return (
    <>
      <Link className="ui-button" href="/finance#manual-accounts">
        Manage saved accounts
      </Link>
      <Accounts />
    </>
  );
}
