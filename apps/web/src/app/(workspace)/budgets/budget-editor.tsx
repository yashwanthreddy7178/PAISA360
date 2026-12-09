"use client";

import Link from "next/link";
import { useRef, type FormEvent, type ReactNode } from "react";
import {
  EditorDialog,
  EditorNotice,
  Failure,
  useOpenEditor,
  useSave,
} from "@/components/editing";
import { SelectField, TextField } from "@/components/fields";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { trimDecimal } from "../../../lib/decimal";
import { setBudget } from "./actions";
import { type FieldErrors, failureMessages, parseBudget } from "./budget-edit";
import type { BudgetActual } from "./budget-view";

export type ExpenseCategory = { id: string; name: string };
type Editing = { kind: "new" } | { kind: "edit"; budget: BudgetActual };

export { EditorNotice };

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
  return (
    <EditorDialog<Editing>
      title={(editing) =>
        editing.kind === "new"
          ? "Set a budget"
          : `Edit the ${editing.budget.category} budget`
      }
      render={(editing, { finish, close }) => (
        <BudgetForm
          budget={editing.kind === "edit" ? editing.budget : null}
          categories={categories}
          month={month}
          monthName={monthName}
          onDone={finish}
          onCancel={close}
        />
      )}
    >
      {children}
    </EditorDialog>
  );
}

export function NewBudgetButton({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  const open = useOpenEditor<Editing>();
  return (
    <Button id={id} onClick={() => open({ kind: "new" })}>
      {children}
    </Button>
  );
}

export function EditBudgetButton({ budget }: { budget: BudgetActual }) {
  const open = useOpenEditor<Editing>();
  return (
    <Button
      variant="link"
      className="ms-auto mt-1 flex h-8 px-2 text-[13px] underline"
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
  const { pending, errors, setErrors, failure, save } = useSave<FieldErrors>(
    onDone,
    failureMessages,
  );
  const form = useRef<HTMLFormElement>(null);

  if (!budget && categories === null) {
    return (
      <div className="grid gap-3">
        <Failure message="Categories are unavailable right now. Reload the page to try again." />
        <Close onCancel={onCancel} />
      </div>
    );
  }
  if (!budget && categories?.length === 0) {
    return (
      <div className="grid gap-3">
        <p>
          Budgets are set for spending categories, and there are none yet.{" "}
          <Link href="/transactions" className="text-primary underline">
            Add a category
          </Link>{" "}
          on the Transactions page first.
        </p>
        <Close onCancel={onCancel} />
      </div>
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const parsed = parseBudget(
      {
        categoryId: budget?.category_id ?? data.get("categoryId"),
        month: budget?.month.slice(0, 7) ?? data.get("month"),
        currency: budget?.currency ?? data.get("currency"),
        planned: data.get("planned"),
        rollover: data.get("rollover") === "on",
      },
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
    save(
      () => setBudget(parsed.value),
      parsed.value.month === month
        ? "Budget saved."
        : `Budget saved for ${parsed.value.month}.`,
    );
  }

  return (
    <form
      ref={form}
      className="grid gap-3"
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
          <SelectField
            label="Spending category"
            name="categoryId"
            error={errors.categoryId}
          >
            {(categories ?? []).map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </SelectField>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3">
            <TextField
              label="Month"
              type="month"
              name="month"
              defaultValue={month}
              required
              error={errors.month}
            />
            <SelectField label="Currency" name="currency" defaultValue="USD">
              <option value="USD">USD</option>
              <option value="INR">INR</option>
            </SelectField>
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
      <Field orientation="horizontal">
        <Checkbox
          id="budget-rollover"
          name="rollover"
          defaultChecked={budget?.rollover ?? false}
        />
        <FieldLabel htmlFor="budget-rollover">
          Carry unused money over from the month before
        </FieldLabel>
      </Field>
      <Failure message={failure} />
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save budget"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Close({ onCancel }: { onCancel: () => void }) {
  return (
    <DialogFooter>
      <Button variant="outline" onClick={onCancel}>
        Close
      </Button>
    </DialogFooter>
  );
}
