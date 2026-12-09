"use client";

import Link from "next/link";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { DateField, SelectField, TextField } from "@/components/fields";
import {
  EditorDialog,
  EditorNotice as Notice,
  Failure as FailureText,
  useOpenEditor,
  useSave as useActionSave,
} from "@/components/editing";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MoreHorizontalIcon } from "lucide-react";
import { Money } from "@/components/money";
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

const useSave = (onDone: (message: string) => void) =>
  useActionSave<FieldErrors>(onDone, failureMessages);

/** Holds the page's one dialog. The header and each row open it. */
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
  return (
    <EditorDialog<Editing>
      title={(editing) => titles[editing.kind]}
      render={(editing, { finish, close }) =>
        editing.kind === "record" ? (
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
        )
      }
    >
      {children}
    </EditorDialog>
  );
}

export function EditorNotice() {
  return <Notice className="text-sm text-muted-foreground" />;
}

export function HeaderActions() {
  const open = useOpenEditor<Editing>();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" onClick={() => open({ kind: "category" })}>
        Add category
      </Button>
      <Button variant="outline" onClick={() => open({ kind: "rule" })}>
        Add merchant rule
      </Button>
      <Button id="record-transaction" onClick={() => open({ kind: "record" })}>
        Record transaction
      </Button>
    </div>
  );
}

export function RowActions({ transaction }: { transaction: Transaction }) {
  const open = useOpenEditor<Editing>();
  if (transaction.kind === "transfer") return null;
  const name = transaction.merchant ?? "this transaction";
  return (
    // Not modal: a modal menu that opens a dialog can leave the page unclickable.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Actions for ${name}`}>
          <MoreHorizontalIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          aria-label={`Change the category of ${name}`}
          onSelect={() => open({ kind: "recategorize", transaction })}
        >
          Category
        </DropdownMenuItem>
        {canSplit(transaction) && (
          <DropdownMenuItem
            aria-label={`${transaction.split ? "Edit the split of" : "Split"} ${name}`}
            onSelect={() => open({ kind: "split", transaction })}
          >
            {transaction.split ? "Edit split" : "Split"}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type FormProps = {
  onDone: (message: string) => void;
  onCancel: () => void;
};

function Failure({ message }: { message: string }) {
  return <FailureText message={message} />;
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
    <DialogFooter>
      <Button variant="outline" onClick={onCancel}>
        Cancel
      </Button>
      {children}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : label}
      </Button>
    </DialogFooter>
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
      <div className="grid gap-3">
        <p>
          Transactions are recorded on an active manual account. Linked accounts
          sync from Plaid.{" "}
          <Link
            href="/accounts#add-manual-account"
            className="text-primary underline"
          >
            Add a manual account
          </Link>{" "}
          first.
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Close
          </Button>
        </DialogFooter>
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
      className="grid gap-3"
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
      <DateField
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
      className="grid gap-3"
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
      <div className="grid gap-3">
        <p>A rule files transactions under a category. Add a category first.</p>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Close
          </Button>
        </DialogFooter>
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
      className="grid gap-3"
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
      <DateField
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
      className="grid gap-3"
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
        <p className="text-sm text-muted-foreground">
          This transaction is split, so its allocations decide where it counts.
        </p>
      )}
      <p className="text-sm text-muted-foreground">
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
      <div className="grid gap-3">
        <FailureText message="The current split can't be loaded right now. Try again later." />
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Close
          </Button>
        </DialogFooter>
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
      className="grid gap-3"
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
      <ul className="grid gap-3">
        {lines.map((line, index) => (
          <li
            key={index}
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,9rem)_auto] items-end gap-2 max-[480px]:grid-cols-1"
          >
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
                variant="outline"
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
      <FailureText message={errors.split ?? ""} />
      <Button
        variant="outline"
        disabled={lines.length >= SPLIT_LIMIT}
        onClick={() => setLines([...lines, { categoryId: "", amount: "" }])}
      >
        Add a line
      </Button>
      <Failure message={failure} />
      <FormActions pending={pending} label="Save split" onCancel={onCancel}>
        {transaction.split && (
          <Button
            variant="outline"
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
