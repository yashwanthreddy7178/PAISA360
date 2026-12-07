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
import { Money } from "../../../components/ui/money";
import { trimDecimal } from "../../../lib/decimal";
import {
  createCategory,
  createRule,
  readSplit,
  recordTransaction,
  saveSplit,
  setCategory,
} from "./actions";
import {
  type ActionResult,
  type FieldErrors,
  type Kind,
  type SplitLine,
  SPLIT_LIMIT,
  canSplit,
  failureMessages,
  parseCategory,
  parseCategoryChoice,
  parseRule,
  parseSplit,
  parseTransaction,
  remainingToSplit,
} from "./transaction-edit";
import type { Category, Transaction } from "./transaction-view";

export type ManualAccount = { id: string; name: string; currency: string };

// One member per kind, so checking `kind` narrows to the right member.
type Editing =
  | { kind: "record" }
  | { kind: "category" }
  | { kind: "rule" }
  | { kind: "recategorize"; transaction: Transaction }
  | { kind: "split"; transaction: Transaction };

const titles: Record<Editing["kind"], string> = {
  record: "Record a transaction",
  category: "Add a category",
  rule: "Add a merchant rule",
  recategorize: "Change category",
  split: "Split across categories",
};

const EditorContext = createContext<{
  open: (editing: Editing) => void;
  notice: string;
}>({ open: () => undefined, notice: "" });

// A failed or interrupted action resolves to a result, so the dialog keeps the input.
async function attempt(
  save: () => Promise<ActionResult>,
): Promise<ActionResult> {
  try {
    return await save();
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

function useSave(onDone: (message: string) => void) {
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState("");

  function save(run: () => Promise<ActionResult>, message: string) {
    setFailure("");
    startTransition(async () => {
      const result = await attempt(run);
      if (result.ok) {
        onDone(message);
        return;
      }
      setErrors(result.errors ?? {});
      setFailure(failureMessages[result.reason]);
    });
  }

  return { pending, errors, setErrors, failure, save };
}

/** Holds the page's one dialog. The header and each row open it through context. */
export function TransactionEditor({
  accounts,
  categories,
  today,
  children,
}: {
  accounts: ManualAccount[];
  categories: Category[];
  today: string;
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
  const close = () => dialog.current?.close();

  return (
    <EditorContext.Provider value={context}>
      {children}
      <dialog
        ref={dialog}
        className="transactions-dialog"
        aria-labelledby="transaction-dialog-title"
        onClose={() => {
          setEditing(null);
          if (opener.current?.isConnected) opener.current.focus();
        }}
      >
        {editing && (
          <>
            <h2 id="transaction-dialog-title">{titles[editing.kind]}</h2>
            {editing.kind === "record" ? (
              <RecordForm
                accounts={accounts}
                categories={categories}
                today={today}
                onDone={finish}
                onCancel={close}
              />
            ) : editing.kind === "category" ? (
              <CategoryForm onDone={finish} onCancel={close} />
            ) : editing.kind === "rule" ? (
              <RuleForm
                categories={categories}
                today={today}
                onDone={finish}
                onCancel={close}
              />
            ) : editing.kind === "recategorize" ? (
              <RecategorizeForm
                transaction={editing.transaction}
                categories={categories}
                onDone={finish}
                onCancel={close}
              />
            ) : (
              <SplitForm
                transaction={editing.transaction}
                categories={categories}
                onDone={finish}
                onCancel={close}
              />
            )}
          </>
        )}
      </dialog>
    </EditorContext.Provider>
  );
}

export function EditorNotice() {
  const { notice } = useContext(EditorContext);
  return (
    <p className="transactions-note" role="status">
      {notice}
    </p>
  );
}

export function HeaderActions() {
  const { open } = useContext(EditorContext);
  return (
    <div className="transactions-actions">
      <Button
        className="transactions-secondary"
        onClick={() => open({ kind: "category" })}
      >
        Add category
      </Button>
      <Button
        className="transactions-secondary"
        onClick={() => open({ kind: "rule" })}
      >
        Add merchant rule
      </Button>
      <Button id="record-transaction" onClick={() => open({ kind: "record" })}>
        Record transaction
      </Button>
    </div>
  );
}

export function RowActions({ transaction }: { transaction: Transaction }) {
  const { open } = useContext(EditorContext);
  if (transaction.kind === "transfer") return null;
  const name = transaction.merchant ?? "this transaction";
  return (
    <details className="transactions-row-menu">
      <summary aria-label={`Actions for ${name}`}>···</summary>
      <div className="transactions-row-options">
        <Button
          className="transactions-secondary"
          aria-label={`Change the category of ${name}`}
          onClick={() => open({ kind: "recategorize", transaction })}
        >
          Category
        </Button>
        {canSplit(transaction) && (
          <Button
            className="transactions-secondary"
            aria-label={`${transaction.split ? "Edit the split of" : "Split"} ${name}`}
            onClick={() => open({ kind: "split", transaction })}
          >
            {transaction.split ? "Edit split" : "Split"}
          </Button>
        )}
      </div>
    </details>
  );
}

type FormProps = {
  onDone: (message: string) => void;
  onCancel: () => void;
};

function Failure({ message }: { message: string }) {
  return message ? (
    <p className="transactions-failed" role="alert">
      {message}
    </p>
  ) : null;
}

function FormActions({
  pending,
  label,
  onCancel,
  children,
}: {
  pending: boolean;
  label: string;
  onCancel: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="transactions-actions transactions-form-actions">
      <Button className="transactions-secondary" onClick={onCancel}>
        Cancel
      </Button>
      {children}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : label}
      </Button>
    </div>
  );
}

function SelectField({
  label,
  name,
  error,
  children,
  ...props
}: {
  label: string;
  name: string;
  error?: string;
  children: ReactNode;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="ui-field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="ui-input"
        name={name}
        value={props.value}
        defaultValue={props.defaultValue}
        onChange={
          props.onChange && ((event) => props.onChange?.(event.target.value))
        }
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      >
        {children}
      </select>
      {error && (
        <p id={`${id}-error`} className="ui-field-error">
          {error}
        </p>
      )}
    </div>
  );
}

function DateInput({
  label,
  name,
  error,
  max,
  defaultValue,
}: {
  label: string;
  name: string;
  error?: string;
  max?: string;
  defaultValue: string;
}) {
  const id = useId();
  return (
    <div className="ui-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="ui-input"
        type="date"
        name={name}
        max={max}
        defaultValue={defaultValue}
        required
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && (
        <p id={`${id}-error`} className="ui-field-error">
          {error}
        </p>
      )}
    </div>
  );
}

function CategoryOptions({
  categories,
  kind,
}: {
  categories: Category[];
  kind?: Kind;
}) {
  const groups: [Kind, string][] = [
    ["expense", "Spending"],
    ["income", "Income"],
  ];
  return (
    <>
      {groups
        .filter(([group]) => !kind || group === kind)
        .map(([group, label]) => {
          const options = categories.filter((item) => item.kind === group);
          return options.length ? (
            <optgroup key={group} label={label}>
              {options.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </optgroup>
          ) : null;
        })}
    </>
  );
}

function focusFirst(form: HTMLFormElement | null, errors: FieldErrors) {
  const first = Object.keys(errors)[0];
  if (first) form?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
}

function fields(form: HTMLFormElement, names: string[]) {
  const data = new FormData(form);
  return Object.fromEntries(names.map((name) => [name, data.get(name)]));
}

function RecordForm({
  accounts,
  categories,
  today,
  onDone,
  onCancel,
}: FormProps & {
  accounts: ManualAccount[];
  categories: Category[];
  today: string;
}) {
  const { pending, errors, setErrors, failure, save } = useSave(onDone);
  const [kind, setKind] = useState<Kind>("expense");
  const form = useRef<HTMLFormElement>(null);

  if (accounts.length === 0) {
    return (
      <div className="transactions-form">
        <p>
          Transactions are recorded on an active manual account. Linked accounts
          sync from Plaid.{" "}
          <Link href="/accounts#add-manual-account">Add a manual account</Link>{" "}
          first.
        </p>
        <div className="transactions-actions transactions-form-actions">
          <Button className="transactions-secondary" onClick={onCancel}>
            Close
          </Button>
        </div>
      </div>
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = fields(event.currentTarget, [
      "accountId",
      "kind",
      "merchant",
      "effectiveDate",
      "amount",
      "categoryId",
    ]);
    const parsed = parseTransaction(input, today, categories);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      focusFirst(form.current, parsed.errors);
      return;
    }
    setErrors({});
    save(() => recordTransaction(parsed.value), "Transaction recorded.");
  }

  return (
    <form
      ref={form}
      className="transactions-form"
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      <SelectField label="Account" name="accountId" error={errors.accountId}>
        {accounts.map(({ id, name, currency }) => (
          <option key={id} value={id}>
            {name} ({currency})
          </option>
        ))}
      </SelectField>
      <SelectField
        label="Type"
        name="kind"
        value={kind}
        onChange={(value) => setKind(value === "income" ? "income" : "expense")}
        error={errors.kind}
      >
        <option value="expense">Spending</option>
        <option value="income">Income</option>
      </SelectField>
      <TextField
        name="merchant"
        label="Merchant or description"
        maxLength={200}
        required
        error={errors.merchant}
      />
      <DateInput
        label="Date"
        name="effectiveDate"
        max={today}
        defaultValue={today}
        error={errors.effectiveDate}
      />
      <TextField
        name="amount"
        label="Amount"
        inputMode="decimal"
        maxLength={30}
        required
        hint="Enter the amount without a sign. The type says which way it went."
        error={errors.amount}
      />
      <SelectField
        key={kind}
        label="Category"
        name="categoryId"
        defaultValue=""
        error={errors.categoryId}
      >
        <option value="">Let merchant rules decide</option>
        <CategoryOptions categories={categories} kind={kind} />
      </SelectField>
      <Failure message={failure} />
      <FormActions
        pending={pending}
        label="Save transaction"
        onCancel={onCancel}
      />
    </form>
  );
}

function CategoryForm({ onDone, onCancel }: FormProps) {
  const { pending, errors, setErrors, failure, save } = useSave(onDone);
  const form = useRef<HTMLFormElement>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseCategory(fields(event.currentTarget, ["name", "kind"]));
    if (!parsed.ok) {
      setErrors(parsed.errors);
      focusFirst(form.current, parsed.errors);
      return;
    }
    setErrors({});
    save(() => createCategory(parsed.value), `${parsed.value.name} added.`);
  }

  return (
    <form
      ref={form}
      className="transactions-form"
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      <TextField
        name="name"
        label="Category name"
        maxLength={200}
        required
        error={errors.name}
      />
      <SelectField
        label="Used for"
        name="kind"
        defaultValue="expense"
        error={errors.kind}
      >
        <option value="expense">Spending</option>
        <option value="income">Income</option>
      </SelectField>
      <Failure message={failure} />
      <FormActions
        pending={pending}
        label="Save category"
        onCancel={onCancel}
      />
    </form>
  );
}

function RuleForm({
  categories,
  today,
  onDone,
  onCancel,
}: FormProps & { categories: Category[]; today: string }) {
  const { pending, errors, setErrors, failure, save } = useSave(onDone);
  const form = useRef<HTMLFormElement>(null);

  if (categories.length === 0) {
    return (
      <div className="transactions-form">
        <p>A rule files transactions under a category. Add a category first.</p>
        <div className="transactions-actions transactions-form-actions">
          <Button className="transactions-secondary" onClick={onCancel}>
            Close
          </Button>
        </div>
      </div>
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseRule(
      fields(event.currentTarget, [
        "merchant",
        "categoryId",
        "effectiveFrom",
        "priority",
      ]),
      categories,
    );
    if (!parsed.ok) {
      setErrors(parsed.errors);
      focusFirst(form.current, parsed.errors);
      return;
    }
    setErrors({});
    save(() => createRule(parsed.value), "Merchant rule added.");
  }

  return (
    <form
      ref={form}
      className="transactions-form"
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      <p>
        New transactions from this merchant are filed under the category. A
        category you set yourself always wins.
      </p>
      <TextField
        name="merchant"
        label="Merchant"
        maxLength={200}
        required
        hint="Matched without regard to case or extra spaces."
        error={errors.merchant}
      />
      <SelectField label="Category" name="categoryId" error={errors.categoryId}>
        <CategoryOptions categories={categories} />
      </SelectField>
      <DateInput
        label="Applies from"
        name="effectiveFrom"
        defaultValue={today}
        error={errors.effectiveFrom}
      />
      <TextField
        name="priority"
        label="Priority"
        inputMode="numeric"
        defaultValue="0"
        maxLength={5}
        hint="When rules overlap, the higher number wins."
        error={errors.priority}
      />
      <Failure message={failure} />
      <FormActions pending={pending} label="Save rule" onCancel={onCancel} />
    </form>
  );
}

function RecategorizeForm({
  transaction,
  categories,
  onDone,
  onCancel,
}: FormProps & { transaction: Transaction; categories: Category[] }) {
  const { pending, errors, setErrors, failure, save } = useSave(onDone);
  const kind = transaction.kind === "income" ? "income" : "expense";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const choice = new FormData(event.currentTarget).get("categoryId");
    const parsed = parseCategoryChoice(choice, transaction, categories);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      return;
    }
    setErrors({});
    save(
      () => setCategory(transaction.id, kind, parsed.value),
      "Category saved.",
    );
  }

  return (
    <form
      className="transactions-form"
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      <p>
        {transaction.merchant ?? "This transaction"} ·{" "}
        <Money
          amount={transaction.amount}
          currency={transaction.currency}
          showCurrencyCode={false}
        />
      </p>
      <SelectField
        label="Category"
        name="categoryId"
        defaultValue={transaction.category_id ?? ""}
        error={errors.categoryId}
      >
        <option value="">Uncategorized</option>
        <CategoryOptions categories={categories} kind={kind} />
      </SelectField>
      {transaction.split && (
        <p className="transactions-note">
          This transaction is split, so its allocations decide where it counts.
        </p>
      )}
      <p className="transactions-note">
        Merchant rules won&apos;t change a category you set here.
      </p>
      <Failure message={failure} />
      <FormActions
        pending={pending}
        label="Save category"
        onCancel={onCancel}
      />
    </form>
  );
}

function SplitForm({
  transaction,
  categories,
  onDone,
  onCancel,
}: FormProps & { transaction: Transaction; categories: Category[] }) {
  const { pending, errors, setErrors, failure, save } = useSave(onDone);
  const kind = transaction.kind === "income" ? "income" : "expense";
  const total = trimDecimal(transaction.amount);
  const [lines, setLines] = useState<SplitLine[] | null>(
    transaction.split
      ? null
      : [
          { categoryId: transaction.category_id ?? "", amount: total },
          { categoryId: "", amount: "" },
        ],
  );
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!transaction.split) return;
    let active = true;
    readSplit(transaction.id).then(
      (stored) => {
        if (!active) return;
        if (stored) {
          setLines(
            stored.map(({ categoryId, amount }) => ({
              categoryId,
              amount: trimDecimal(amount),
            })),
          );
        } else setLoadFailed(true);
      },
      () => active && setLoadFailed(true),
    );
    return () => {
      active = false;
    };
  }, [transaction.id, transaction.split]);

  if (loadFailed) {
    return (
      <div className="transactions-form">
        <p className="transactions-failed" role="alert">
          The current split can&apos;t be loaded right now. Try again later.
        </p>
        <div className="transactions-actions transactions-form-actions">
          <Button className="transactions-secondary" onClick={onCancel}>
            Close
          </Button>
        </div>
      </div>
    );
  }
  if (!lines) return <p role="status">Loading the current split…</p>;

  const remaining = remainingToSplit(lines, total);
  const update = (index: number, change: Partial<SplitLine>) =>
    setLines(
      lines.map((line, at) => (at === index ? { ...line, ...change } : line)),
    );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseSplit(lines, transaction, categories);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      return;
    }
    setErrors({});
    save(
      () =>
        saveSplit(
          transaction.id,
          { kind, amount: transaction.amount },
          parsed.value,
        ),
      "Split saved.",
    );
  }

  return (
    <form
      className="transactions-form"
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      <p>
        Split{" "}
        <Money
          amount={total}
          currency={transaction.currency}
          showCurrencyCode={false}
        />{" "}
        from {transaction.merchant ?? "this transaction"} across categories.
        Budgets and reports count each part in its own category.
        {total.startsWith("-") && " Enter negative amounts, as the refund is."}
      </p>
      <ul className="transactions-split-lines">
        {lines.map((line, index) => (
          <li key={index}>
            <SelectField
              label={`Category ${index + 1}`}
              name={`category-${index}`}
              value={line.categoryId}
              onChange={(value) => update(index, { categoryId: value })}
              error={errors[`category-${index}`]}
            >
              <option value="">Choose a category</option>
              <CategoryOptions categories={categories} kind={kind} />
            </SelectField>
            <TextField
              name={`amount-${index}`}
              label={`Amount ${index + 1}`}
              inputMode="decimal"
              maxLength={30}
              value={line.amount}
              onChange={(event) =>
                update(index, { amount: event.target.value })
              }
              error={errors[`amount-${index}`]}
            />
            {lines.length > 2 && (
              <Button
                className="transactions-secondary"
                aria-label={`Remove line ${index + 1}`}
                onClick={() => setLines(lines.filter((_, at) => at !== index))}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
      <p role="status">
        {remaining === null ? (
          "Enter each amount as a number."
        ) : (
          <>
            Left to allocate:{" "}
            <Money
              amount={remaining}
              currency={transaction.currency}
              showCurrencyCode={false}
            />
          </>
        )}
      </p>
      {errors.split && (
        <p className="transactions-failed" role="alert">
          {errors.split}
        </p>
      )}
      <Button
        className="transactions-secondary"
        disabled={lines.length >= SPLIT_LIMIT}
        onClick={() => setLines([...lines, { categoryId: "", amount: "" }])}
      >
        Add a line
      </Button>
      <Failure message={failure} />
      <FormActions pending={pending} label="Save split" onCancel={onCancel}>
        {transaction.split && (
          <Button
            className="transactions-secondary"
            disabled={pending}
            onClick={() =>
              save(
                () =>
                  saveSplit(
                    transaction.id,
                    { kind, amount: transaction.amount },
                    [],
                  ),
                "Split removed.",
              )
            }
          >
            Remove split
          </Button>
        )}
      </FormActions>
    </form>
  );
}
