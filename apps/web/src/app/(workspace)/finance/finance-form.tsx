"use client";

import { useActionState, useState, type ReactNode } from "react";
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

export function RepeatingAmounts({
  label,
  choices,
  initial = [],
}: {
  label: string;
  choices?: { id: string; name: string }[];
  initial?: { key: string; amount: string }[];
}) {
  const [count, setCount] = useState(Math.max(choices ? 2 : 0, initial.length));
  return (
    <fieldset className={styles.repeating}>
      <legend>{label}</legend>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={styles.form}>
          {choices ? (
            <label>
              Category {index + 1}
              <select name="line_key" defaultValue={initial[index]?.key ?? ""}>
                <option value="">Choose a category</option>
                {choices.map((choice) => (
                  <option key={choice.id} value={choice.id}>
                    {choice.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              Deduction {index + 1}
              <input name="line_key" defaultValue={initial[index]?.key} />
            </label>
          )}
          <label>
            Amount {index + 1}
            <input
              name="line_amount"
              inputMode="decimal"
              defaultValue={initial[index]?.amount}
            />
          </label>
        </div>
      ))}
      <button
        type="button"
        disabled={count >= 50}
        onClick={() => setCount(count + 1)}
      >
        Add row
      </button>
      <button
        type="button"
        disabled={count === 0}
        onClick={() => setCount(count - 1)}
      >
        Remove last row
      </button>
    </fieldset>
  );
}
