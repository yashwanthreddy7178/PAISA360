"use client";

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import { Button, TextField } from "../../../components/ui/form";
import { trimDecimal } from "../../../lib/decimal";
import { setBudget } from "./actions";
import {
  type ActionResult,
  type FieldErrors,
  failureMessages,
  parseBudget,
} from "./budget-edit";
import type { BudgetActual } from "./budget-view";
import styles from "./budgets.module.css";

export type ExpenseCategory = { id: string; name: string };
type Editing = { kind: "new" } | { kind: "edit"; budget: BudgetActual };

const EditorContext = createContext<{
  open: (editing: Editing) => void;
  notice: string;
}>({ open: () => undefined, notice: "" });

/** Holds the page's one dialog. Buttons in the header and rows open it. */
export function BudgetEditor({
  categories,
  month,
  monthName,
  children,
}: {
  categories: ExpenseCategory[] | null;
  month: string;
  monthName: string;
  children: ReactNode;
}) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [notice, setNotice] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (editing && !dialog.current?.open) dialog.current?.showModal();
  }, [editing]);

  const open = useCallback((next: Editing) => {
    opener.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setNotice("");
    setEditing(next);
  }, []);
  const context = useMemo(() => ({ open, notice }), [open, notice]);

  function finish(message: string) {
    setNotice(message);
    dialog.current?.close();
  }

  return (
    <EditorContext.Provider value={context}>
      {children}
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby="budget-dialog-title"
        onClose={() => {
          setEditing(null);
          if (opener.current?.isConnected) opener.current.focus();
        }}
      >
        {editing && (
          <>
            <h2 id="budget-dialog-title">
              {editing.kind === "new"
                ? "Set a budget"
                : `Edit the ${editing.budget.category} budget`}
            </h2>
            <BudgetForm
              budget={editing.kind === "edit" ? editing.budget : null}
              categories={categories}
              month={month}
              monthName={monthName}
              onDone={finish}
              onCancel={() => dialog.current?.close()}
            />
          </>
        )}
      </dialog>
    </EditorContext.Provider>
  );
}

export function EditorNotice() {
  const { notice } = useContext(EditorContext);
  return <p role="status">{notice}</p>;
}

export function NewBudgetButton({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  const { open } = useContext(EditorContext);
  return (
    <Button id={id} onClick={() => open({ kind: "new" })}>
      {children}
    </Button>
  );
}

export function EditBudgetButton({ budget }: { budget: BudgetActual }) {
  const { open } = useContext(EditorContext);
  return (
    <Button
      className={styles.edit}
      aria-label={`Edit the ${budget.category} budget in ${budget.currency}`}
      onClick={() => open({ kind: "edit", budget })}
    >
      Edit
    </Button>
  );
}

function BudgetForm({
  budget,
  categories,
  month,
  monthName,
  onDone,
  onCancel,
}: {
  budget: BudgetActual | null;
  categories: ExpenseCategory[] | null;
  month: string;
  monthName: string;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const ids = { category: useId(), month: useId(), currency: useId() };

  if (!budget && categories === null) {
    return (
      <div className={styles.form}>
        <p className={styles.failed} role="alert">
          Categories are unavailable right now. Reload the page to try again.
        </p>
        <Close onCancel={onCancel} />
      </div>
    );
  }
  if (!budget && categories?.length === 0) {
    return (
      <div className={styles.form}>
        <p>
          Budgets are set for spending categories, and there are none yet.{" "}
          <Link href="/transactions">Add a category</Link> on the Transactions
          page first.
        </p>
        <Close onCancel={onCancel} />
      </div>
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const input = budget
      ? {
          categoryId: budget.category_id,
          month: budget.month.slice(0, 7),
          currency: budget.currency,
          planned: data.get("planned"),
          rollover: data.get("rollover") === "on",
        }
      : {
          categoryId: data.get("categoryId"),
          month: data.get("month"),
          currency: data.get("currency"),
          planned: data.get("planned"),
          rollover: data.get("rollover") === "on",
        };
    const parsed = parseBudget(
      input,
      budget ? null : (categories ?? []).map(({ id }) => id),
    );
    if (!parsed.ok) {
      setErrors(parsed.errors);
      const first = Object.keys(parsed.errors)[0];
      if (first) {
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      }
      return;
    }
    setErrors({});
    setFailure("");
    const saved =
      parsed.value.month === month
        ? "Budget saved."
        : `Budget saved for ${parsed.value.month}.`;
    startTransition(async () => {
      let result: ActionResult;
      try {
        result = await setBudget(parsed.value);
      } catch {
        result = { ok: false, reason: "unavailable" };
      }
      if (result.ok) {
        onDone(saved);
        return;
      }
      setErrors(result.errors ?? {});
      setFailure(failureMessages[result.reason]);
    });
  }

  return (
    <form
      ref={form}
      className={styles.form}
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      {budget ? (
        <p>
          {budget.category} · {budget.currency} · {monthName}
        </p>
      ) : (
        <>
          <div className="ui-field">
            <label htmlFor={ids.category}>Spending category</label>
            <select
              id={ids.category}
              className="ui-input"
              name="categoryId"
              aria-invalid={errors.categoryId ? true : undefined}
            >
              {(categories ?? []).map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            {errors.categoryId && (
              <p className="ui-field-error">{errors.categoryId}</p>
            )}
          </div>
          <div className={styles.pair}>
            <div className="ui-field">
              <label htmlFor={ids.month}>Month</label>
              <input
                id={ids.month}
                className="ui-input"
                type="month"
                name="month"
                defaultValue={month}
                required
                aria-invalid={errors.month ? true : undefined}
              />
              {errors.month && <p className="ui-field-error">{errors.month}</p>}
            </div>
            <div className="ui-field">
              <label htmlFor={ids.currency}>Currency</label>
              <select
                id={ids.currency}
                className="ui-input"
                name="currency"
                defaultValue="USD"
              >
                <option value="USD">USD</option>
                <option value="INR">INR</option>
              </select>
            </div>
          </div>
        </>
      )}
      <TextField
        name="planned"
        label="Planned amount"
        inputMode="decimal"
        maxLength={30}
        required
        defaultValue={budget ? trimDecimal(budget.planned) : undefined}
        hint="Saving a category and month that already has a budget replaces it."
        error={errors.planned}
      />
      <label className={styles.check}>
        <input
          type="checkbox"
          name="rollover"
          defaultChecked={budget?.rollover ?? false}
        />{" "}
        Carry unused money over from the month before
      </label>
      {failure && (
        <p className={styles.failed} role="alert">
          {failure}
        </p>
      )}
      <div className={styles.actions}>
        <Button className={styles.secondary} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save budget"}
        </Button>
      </div>
    </form>
  );
}

function Close({ onCancel }: { onCancel: () => void }) {
  return (
    <div className={styles.actions}>
      <Button className={styles.secondary} onClick={onCancel}>
        Close
      </Button>
    </div>
  );
}
