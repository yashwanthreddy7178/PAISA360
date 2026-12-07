"use client";

import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import { EmptyState, ErrorState } from "../../../components/ui/feedback";
import { Button, TextField } from "../../../components/ui/form";
import { Money } from "../../../components/ui/money";
import { trimDecimal } from "../../../lib/decimal";
import {
  createDebt,
  recordDebtRate,
  setDebtClosed,
  updateDebt,
} from "./actions";
import {
  type ActionResult,
  type FieldErrors,
  type StoredDebt,
  failureMessages,
  parseDebt,
  parseDebtChanges,
  parseRateChange,
  rateToPercent,
} from "./debt-view";
import styles from "./debts.module.css";

export type LinkableAccount = { id: string; name: string; currency: string };

type DialogAction =
  { kind: "add" } | { kind: "edit" | "rate" | "close"; debt: StoredDebt };

const titles: Record<DialogAction["kind"], string> = {
  add: "Add a debt",
  edit: "Edit debt",
  rate: "Record a rate change",
  close: "Close debt",
};

const dateFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

function showDate(value: string) {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? value : dateFormat.format(parsed);
}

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

  return { pending, errors, setErrors, failure, setFailure, save };
}

export function StoredDebts({
  debts,
  accounts,
  accountNames,
  today,
}: {
  debts: StoredDebt[] | null;
  accounts: LinkableAccount[];
  accountNames: Record<string, string>;
  today: string;
}) {
  const [action, setAction] = useState<DialogAction | null>(null);
  const [notice, setNotice] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const reopen = useSave(setNotice);

  useEffect(() => {
    if (action && !dialog.current?.open) dialog.current?.showModal();
  }, [action]);

  function finish(message: string) {
    setNotice(message);
    dialog.current?.close();
    addButton.current?.focus();
  }

  const close = () => dialog.current?.close();
  const open = debts?.filter((debt) => !debt.closed_on) ?? [];
  const closed = debts?.filter((debt) => debt.closed_on) ?? [];

  return (
    <section
      className={`feature-card feature-panel ${styles.stored}`}
      aria-labelledby="stored-debts-heading"
    >
      <h2 id="stored-debts-heading">Stored debts</h2>
      {debts === null ? (
        <ErrorState
          title="Debts are unavailable"
          message="Reload the page to try again. Your debts are unchanged."
        />
      ) : (
        <>
          <p role="status">{notice}</p>
          {reopen.failure && (
            <p className={styles.failed} role="alert">
              {reopen.failure}
            </p>
          )}
          {open.length ? (
            <ul className={styles.list}>
              {open.map((debt) => (
                <DebtRow
                  key={debt.id}
                  debt={debt}
                  account={debt.account_id && accountNames[debt.account_id]}
                >
                  <details className={styles.menu}>
                    <summary aria-label={`Actions for ${debt.name}`}>
                      ···
                    </summary>
                    <div className={styles.options}>
                      <Button
                        className={styles.secondary}
                        aria-label={`Edit ${debt.name}`}
                        onClick={() => setAction({ kind: "edit", debt })}
                      >
                        Edit
                      </Button>
                      <Button
                        className={styles.secondary}
                        aria-label={`Record a rate change for ${debt.name}`}
                        onClick={() => setAction({ kind: "rate", debt })}
                      >
                        Rate change
                      </Button>
                      <Button
                        className={styles.secondary}
                        aria-label={`Close ${debt.name}`}
                        onClick={() => setAction({ kind: "close", debt })}
                      >
                        Close
                      </Button>
                    </div>
                  </details>
                </DebtRow>
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No debts yet"
              message="Add a loan or card to import its repayment schedule and start a forecast from it."
            />
          )}
          <div className={styles.actions}>
            <Button
              id="add-debt"
              ref={addButton}
              onClick={() => setAction({ kind: "add" })}
            >
              Add a debt
            </Button>
          </div>
          {closed.length > 0 && (
            <details className={styles.closed}>
              <summary>Closed debts ({closed.length})</summary>
              <ul className={styles.list}>
                {closed.map((debt) => (
                  <DebtRow
                    key={debt.id}
                    debt={debt}
                    account={debt.account_id && accountNames[debt.account_id]}
                  >
                    <Button
                      className={styles.secondary}
                      aria-label={`Reopen ${debt.name}`}
                      disabled={reopen.pending}
                      onClick={() =>
                        reopen.save(
                          () => setDebtClosed(debt.id, false),
                          `${debt.name} reopened.`,
                        )
                      }
                    >
                      Reopen
                    </Button>
                  </DebtRow>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby="debt-dialog-title"
        onClose={() => setAction(null)}
      >
        {action && (
          <>
            <h2 id="debt-dialog-title">{titles[action.kind]}</h2>
            {action.kind === "add" ? (
              <AddDebtForm
                today={today}
                accounts={accounts}
                onDone={finish}
                onCancel={close}
              />
            ) : action.kind === "edit" ? (
              <EditDebtForm
                debt={action.debt}
                onDone={finish}
                onCancel={close}
              />
            ) : action.kind === "rate" ? (
              <RateForm
                debt={action.debt}
                today={today}
                onDone={finish}
                onCancel={close}
              />
            ) : (
              <CloseDebt debt={action.debt} onDone={finish} onCancel={close} />
            )}
          </>
        )}
      </dialog>
    </section>
  );
}

function DebtRow({
  debt,
  account,
  children,
}: {
  debt: StoredDebt;
  account: string | false | null | undefined;
  children: ReactNode;
}) {
  return (
    <li className={styles.row}>
      <div>
        <h3>{debt.name}</h3>
        <p className={styles.note}>
          {debt.currency} · {debt.term_months}{" "}
          {debt.term_months === 1 ? "month" : "months"} from{" "}
          {showDate(debt.originated_on)}
          {debt.closed_on && ` · Closed ${showDate(debt.closed_on)}`}
          {account && ` · Linked to ${account}`}
        </p>
        <dl className={styles.figures}>
          <div>
            <dt>Borrowed</dt>
            <dd>
              <Money
                amount={debt.original_principal}
                currency={debt.currency}
                showCurrencyCode={false}
              />
            </dd>
          </div>
          <div>
            <dt>Minimum payment</dt>
            <dd>
              <Money
                amount={debt.minimum_payment}
                currency={debt.currency}
                showCurrencyCode={false}
              />
            </dd>
          </div>
          <div>
            <dt>Annual rate</dt>
            <dd>
              {debt.annual_rate === null
                ? "Unavailable"
                : `${rateToPercent(debt.annual_rate)}%`}
            </dd>
          </div>
        </dl>
      </div>
      {children}
    </li>
  );
}

type FormProps = {
  onDone: (message: string) => void;
  onCancel: () => void;
};

function Failure({ message }: { message: string }) {
  return message ? (
    <p className={styles.failed} role="alert">
      {message}
    </p>
  ) : null;
}

function FormActions({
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

function DateField({
  id,
  name,
  label,
  error,
  ...props
}: {
  id: string;
  name: string;
  label: string;
  error?: string;
  min?: string;
  max?: string;
  defaultValue?: string;
}) {
  return (
    <div className="ui-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="ui-input"
        name={name}
        type="date"
        required
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        {...props}
      />
      {error && (
        <p id={`${id}-error`} className="ui-field-error">
          {error}
        </p>
      )}
    </div>
  );
}

function focusFirst(form: HTMLFormElement | null, errors: FieldErrors) {
  const first = Object.keys(errors)[0];
  if (first) form?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
}

function AddDebtForm({
  today,
  accounts,
  onDone,
  onCancel,
}: FormProps & { today: string; accounts: LinkableAccount[] }) {
  const { pending, errors, setErrors, failure, save } = useSave(onDone);
  const form = useRef<HTMLFormElement>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const input = Object.fromEntries(
      [
        "name",
        "currency",
        "originalPrincipal",
        "minimumPayment",
        "termMonths",
        "originatedOn",
        "annualRatePercent",
        "accountId",
      ].map((key) => [key, data.get(key)]),
    );
    const parsed = parseDebt(input, today, accounts);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      focusFirst(form.current, parsed.errors);
      return;
    }
    setErrors({});
    save(() => createDebt(parsed.input), `${parsed.input.name} added.`);
  }

  return (
    <form
      ref={form}
      className={styles.dialogForm}
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      <TextField
        name="name"
        label="Name"
        error={errors.name}
        required
        maxLength={120}
      />
      <div className="ui-field">
        <label htmlFor="debt-currency">Currency</label>
        <select
          id="debt-currency"
          className="ui-input"
          name="currency"
          defaultValue="USD"
        >
          <option value="USD">USD</option>
          <option value="INR">INR</option>
        </select>
      </div>
      <TextField
        name="originalPrincipal"
        label="Amount borrowed"
        inputMode="decimal"
        maxLength={30}
        required
        error={errors.originalPrincipal}
      />
      <TextField
        name="minimumPayment"
        label="Minimum monthly payment"
        inputMode="decimal"
        maxLength={30}
        required
        error={errors.minimumPayment}
      />
      <TextField
        name="termMonths"
        label="Term in months"
        inputMode="numeric"
        maxLength={3}
        required
        error={errors.termMonths}
      />
      <DateField
        id="debt-originated-on"
        name="originatedOn"
        label="Start date"
        max={today}
        defaultValue={today}
        error={errors.originatedOn}
      />
      <TextField
        name="annualRatePercent"
        label="Annual interest rate (%)"
        inputMode="decimal"
        maxLength={14}
        required
        hint="For example, 9.5 for 9.5% a year. It applies from the start date."
        error={errors.annualRatePercent}
      />
      <div className="ui-field">
        <label htmlFor="debt-account">Linked account (optional)</label>
        <select
          id="debt-account"
          className="ui-input"
          name="accountId"
          defaultValue=""
          aria-invalid={errors.accountId ? true : undefined}
          aria-describedby={errors.accountId ? "debt-account-error" : undefined}
        >
          <option value="">No linked account</option>
          {accounts.map(({ id, name, currency }) => (
            <option key={id} value={id}>
              {name} ({currency})
            </option>
          ))}
        </select>
        {errors.accountId && (
          <p id="debt-account-error" className="ui-field-error">
            {errors.accountId}
          </p>
        )}
      </div>
      <Failure message={failure} />
      <FormActions pending={pending} label="Save debt" onCancel={onCancel} />
    </form>
  );
}

function EditDebtForm({
  debt,
  onDone,
  onCancel,
}: FormProps & { debt: StoredDebt }) {
  const { pending, errors, setErrors, failure, save } = useSave(onDone);
  const form = useRef<HTMLFormElement>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const parsed = parseDebtChanges({
      name: data.get("name"),
      minimumPayment: data.get("minimumPayment"),
    });
    if (!parsed.ok) {
      setErrors(parsed.errors);
      focusFirst(form.current, parsed.errors);
      return;
    }
    setErrors({});
    save(() => updateDebt(debt.id, parsed.changes), "Debt updated.");
  }

  return (
    <form
      ref={form}
      className={styles.dialogForm}
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      <TextField
        name="name"
        label="Name"
        defaultValue={debt.name}
        error={errors.name}
        required
        maxLength={120}
      />
      <TextField
        name="minimumPayment"
        label="Minimum monthly payment"
        inputMode="decimal"
        defaultValue={trimDecimal(debt.minimum_payment)}
        maxLength={30}
        required
        error={errors.minimumPayment}
      />
      <Failure message={failure} />
      <FormActions pending={pending} label="Save changes" onCancel={onCancel} />
    </form>
  );
}

function RateForm({
  debt,
  today,
  onDone,
  onCancel,
}: FormProps & { debt: StoredDebt; today: string }) {
  const { pending, errors, setErrors, failure, save } = useSave(onDone);
  const form = useRef<HTMLFormElement>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const parsed = parseRateChange(
      {
        effectiveFrom: data.get("effectiveFrom"),
        annualRatePercent: data.get("annualRatePercent"),
      },
      debt.originated_on,
    );
    if (!parsed.ok) {
      setErrors(parsed.errors);
      focusFirst(form.current, parsed.errors);
      return;
    }
    setErrors({});
    save(
      () => recordDebtRate(debt.id, debt.originated_on, parsed.input),
      "Rate saved.",
    );
  }

  return (
    <form
      ref={form}
      className={styles.dialogForm}
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      <p>
        The new rate for {debt.name} applies from the date you choose. Saving a
        date that already has a rate replaces it.
      </p>
      {debt.rates.length > 0 && (
        <ul className={styles.rates} aria-label="Rate history">
          {debt.rates.map((rate) => (
            <li key={rate.effective_from}>
              From {showDate(rate.effective_from)}:{" "}
              {rateToPercent(rate.annual_rate)}%
            </li>
          ))}
        </ul>
      )}
      <DateField
        id="debt-rate-from"
        name="effectiveFrom"
        label="Effective from"
        min={debt.originated_on}
        defaultValue={today}
        error={errors.effectiveFrom}
      />
      <TextField
        name="annualRatePercent"
        label="Annual interest rate (%)"
        inputMode="decimal"
        maxLength={14}
        required
        error={errors.annualRatePercent}
      />
      <Failure message={failure} />
      <FormActions pending={pending} label="Save rate" onCancel={onCancel} />
    </form>
  );
}

function CloseDebt({
  debt,
  onDone,
  onCancel,
}: FormProps & { debt: StoredDebt }) {
  const { pending, failure, save } = useSave(onDone);
  return (
    <div className={styles.dialogForm} aria-busy={pending}>
      <p>
        Close {debt.name}? It leaves your active debts and takes no new
        repayment schedules. Its rates and imported schedules are kept, and you
        can reopen it later.
      </p>
      <Failure message={failure} />
      <div className={styles.actions}>
        <Button className={styles.secondary} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          disabled={pending}
          onClick={() =>
            save(() => setDebtClosed(debt.id, true), `${debt.name} closed.`)
          }
        >
          {pending ? "Closing…" : "Close debt"}
        </Button>
      </div>
    </div>
  );
}
