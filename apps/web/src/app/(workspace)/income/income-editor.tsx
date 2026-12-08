"use client";

import Link from "next/link";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  DateField,
  EditorDialog,
  EditorNotice,
  Failure as FailureText,
  useOpenEditor,
  useSave as useActionSave,
} from "../../../components/ui/editing";
import { Button, TextField } from "../../../components/ui/form";
import { Money } from "../../../components/ui/money";
import { recordPayroll, recordReceipt } from "./actions";
import {
  type DeductionLine,
  type FieldErrors,
  DEDUCTION_LIMIT,
  failureMessages,
  netFromGross,
  parsePayroll,
  parseReceipt,
} from "./income-edit";
import type { Payroll } from "./income-view";
import styles from "./income.module.css";

export type DepositAccount = { id: string; name: string; currency: string };
type Editing = { kind: "payroll" } | { kind: "receipt"; entry: Payroll };

const useSave = (onDone: (message: string) => void) =>
  useActionSave<FieldErrors>(onDone, failureMessages);

export { EditorNotice };

/** Holds the page's one dialog. Buttons in the header and rows open it. */
export function IncomeEditor({
  accounts,
  today,
  children,
}: {
  accounts: DepositAccount[];
  today: string;
  children: ReactNode;
}) {
  return (
    <EditorDialog<Editing>
      className={styles.dialog}
      titleId="income-dialog-title"
      title={(editing) =>
        editing.kind === "payroll" ? "Add expected pay" : "Record pay received"
      }
      render={(editing, { finish, close }) =>
        editing.kind === "payroll" ? (
          <PayrollForm
            accounts={accounts}
            today={today}
            onDone={finish}
            onCancel={close}
          />
        ) : (
          <ReceiptForm
            entry={editing.entry}
            today={today}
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

export function AddPayButton({ id }: { id?: string }) {
  const open = useOpenEditor<Editing>();
  return (
    <Button id={id} onClick={() => open({ kind: "payroll" })}>
      Add expected pay
    </Button>
  );
}

export function ReceiptButton({
  entry,
  label,
}: {
  entry: Payroll;
  label: string;
}) {
  const open = useOpenEditor<Editing>();
  return (
    <Button
      className={styles.secondary}
      aria-label={label}
      onClick={() => open({ kind: "receipt", entry })}
    >
      Record receipt
    </Button>
  );
}

type FormProps = { onDone: (message: string) => void; onCancel: () => void };

function Failure({ message }: { message: string }) {
  return <FailureText message={message} className={styles.failed} />;
}

function Actions({
  pending,
  label,
  onCancel,
}: {
  pending: boolean;
  label: string;
  onCancel: () => void;
}) {
  return (
    <div className={styles.actions}>
      <Button className={styles.secondary} onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : label}
      </Button>
    </div>
  );
}

function focusFirst(form: HTMLFormElement | null, errors: FieldErrors) {
  const first = Object.keys(errors)[0];
  if (first) form?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
}

function PayrollForm({
  accounts,
  today,
  onDone,
  onCancel,
}: FormProps & { accounts: DepositAccount[]; today: string }) {
  const { pending, errors, setErrors, failure, save } = useSave(onDone);
  const [gross, setGross] = useState("");
  const [lines, setLines] = useState<DeductionLine[]>([
    { name: "", amount: "" },
  ]);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const form = useRef<HTMLFormElement>(null);
  const accountSelect = useId();

  if (accounts.length === 0) {
    return (
      <div className={styles.form}>
        <p>
          Pay is deposited into an active manual asset account, such as
          checking.{" "}
          <Link href="/accounts#add-manual-account">Add a manual account</Link>{" "}
          first.
        </p>
        <div className={styles.actions}>
          <Button className={styles.secondary} onClick={onCancel}>
            Close
          </Button>
        </div>
      </div>
    );
  }

  const currency = accounts.find(({ id }) => id === accountId)?.currency;
  const computed = netFromGross(gross, lines);
  const update = (index: number, change: Partial<DeductionLine>) =>
    setLines(
      lines.map((line, at) => (at === index ? { ...line, ...change } : line)),
    );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const parsed = parsePayroll(
      {
        accountId,
        periodStart: data.get("periodStart"),
        periodEnd: data.get("periodEnd"),
        expectedOn: data.get("expectedOn"),
        gross,
        deductions: lines,
        net: data.get("net"),
      },
      accounts.map(({ id }) => id),
    );
    if (!parsed.ok) {
      setErrors(parsed.errors);
      focusFirst(form.current, parsed.errors);
      return;
    }
    setErrors({});
    save(() => recordPayroll(parsed.value), "Expected pay added.");
  }

  return (
    <form
      ref={form}
      className={styles.form}
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      <div className="ui-field">
        <label htmlFor={accountSelect}>Deposit account</label>
        <select
          id={accountSelect}
          className="ui-input"
          name="accountId"
          value={accountId}
          onChange={(event) => setAccountId(event.target.value)}
          aria-invalid={errors.accountId ? true : undefined}
        >
          {accounts.map(({ id, name, currency: code }) => (
            <option key={id} value={id}>
              {name} ({code})
            </option>
          ))}
        </select>
        {errors.accountId && (
          <p className="ui-field-error">{errors.accountId}</p>
        )}
      </div>
      <div className={styles.pair}>
        <DateField
          label="Pay period starts"
          name="periodStart"
          error={errors.periodStart}
        />
        <DateField
          label="Pay period ends"
          name="periodEnd"
          error={errors.periodEnd}
        />
      </div>
      <DateField
        label="Expected on"
        name="expectedOn"
        defaultValue={today}
        error={errors.expectedOn}
      />
      <TextField
        name="gross"
        label={`Gross pay${currency ? ` (${currency})` : ""}`}
        inputMode="decimal"
        maxLength={30}
        required
        value={gross}
        onChange={(event) => setGross(event.target.value)}
        error={errors.gross}
      />
      <fieldset className={styles.deductions}>
        <legend>Deductions</legend>
        <p>Taxes, retirement and other amounts taken out of gross pay.</p>
        {lines.map((line, index) => (
          <div key={index} className={styles.deduction}>
            <TextField
              name={`deduction-name-${index}`}
              label={`Deduction ${index + 1}`}
              maxLength={200}
              value={line.name}
              onChange={(event) => update(index, { name: event.target.value })}
              error={errors[`deduction-name-${index}`]}
            />
            <TextField
              name={`deduction-amount-${index}`}
              label={`Amount ${index + 1}`}
              inputMode="decimal"
              maxLength={30}
              value={line.amount}
              onChange={(event) =>
                update(index, { amount: event.target.value })
              }
              error={errors[`deduction-amount-${index}`]}
            />
            <Button
              className={styles.secondary}
              aria-label={`Remove deduction ${index + 1}`}
              onClick={() =>
                setLines(
                  lines.length > 1
                    ? lines.filter((_, at) => at !== index)
                    : [{ name: "", amount: "" }],
                )
              }
            >
              Remove
            </Button>
          </div>
        ))}
        {errors.deductions && (
          <p className={styles.failed}>{errors.deductions}</p>
        )}
        <Button
          className={styles.secondary}
          disabled={lines.length >= DEDUCTION_LIMIT}
          onClick={() => setLines([...lines, { name: "", amount: "" }])}
        >
          Add a deduction
        </Button>
      </fieldset>
      <TextField
        name="net"
        label={`Net pay${currency ? ` (${currency})` : ""}`}
        inputMode="decimal"
        maxLength={30}
        required
        hint={
          computed !== null && currency
            ? `Gross pay less deductions is ${computed}.`
            : "Net pay is gross pay less deductions."
        }
        error={errors.net}
      />
      <Failure message={failure} />
      <Actions pending={pending} label="Save pay" onCancel={onCancel} />
    </form>
  );
}

function ReceiptForm({
  entry,
  today,
  onDone,
  onCancel,
}: FormProps & { entry: Payroll; today: string }) {
  const { pending, errors, setErrors, failure, save } = useSave(onDone);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseReceipt(
      { receivedOn: new FormData(event.currentTarget).get("receivedOn") },
      today,
    );
    if (!parsed.ok) {
      setErrors(parsed.errors);
      return;
    }
    setErrors({});
    save(
      () => recordReceipt(entry.id, parsed.value),
      "Pay recorded as received.",
    );
  }

  return (
    <form
      className={styles.form}
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      <p>
        Net pay of <Money amount={entry.net} currency={entry.currency} />{" "}
        expected on {entry.expected_on}. Recording it adds the income to the
        deposit account.
      </p>
      <DateField
        label="Received on"
        name="receivedOn"
        defaultValue={today}
        max={today}
        error={errors.receivedOn}
      />
      <Failure message={failure} />
      <Actions pending={pending} label="Record receipt" onCancel={onCancel} />
    </form>
  );
}
