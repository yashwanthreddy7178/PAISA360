"use client";

import { useActionState, type ReactNode } from "react";
import { updateFinance } from "./actions";
import styles from "./finance.module.css";

export function FinanceForm({
  operation,
  children,
  label = "Save",
}: {
  operation: string;
  children: ReactNode;
  label?: string;
}) {
  const [message, action, pending] = useActionState(updateFinance, "");
  return (
    <form action={action} className={styles.form}>
      <input type="hidden" name="operation" value={operation} />
      {children}
      <button type="submit" disabled={pending}>
        {pending ? "Saving…" : label}
      </button>
      {message && <p role="status">{message}</p>}
    </form>
  );
}
