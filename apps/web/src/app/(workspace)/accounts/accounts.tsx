"use client";

import Link from "next/link";
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { EmptyState, ErrorState } from "../../../components/ui/feedback";
import { Button, TextField } from "../../../components/ui/form";
import { Money } from "../../../components/ui/money";
import {
  type AccountSummary,
  type ActionResult,
  type FieldErrors,
  accountMetrics,
  accountNote,
  failureMessages,
  groupByCountry,
  needsReconnect,
  parseManualAccount,
  parseName,
} from "./account-view";
import {
  archiveManualAccount,
  createManualAccount,
  renameManualAccount,
} from "./actions";

type DialogAction =
  { kind: "add" } | { kind: "edit" | "archive"; account: AccountSummary };

const titles: Record<DialogAction["kind"], string> = {
  add: "Add manual account",
  edit: "Rename manual account",
  archive: "Archive account",
};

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

export function Accounts({
  accounts,
  today,
}: {
  accounts: AccountSummary[] | null;
  today: string;
}) {
  const [action, setAction] = useState<DialogAction | null>(null);
  const [notice, setNotice] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (action && !dialog.current?.open) dialog.current?.showModal();
  }, [action]);

  function finish(message: string) {
    setNotice(message);
    dialog.current?.close();
    addButton.current?.focus();
  }

  const close = () => dialog.current?.close();
  const metrics = accountMetrics(accounts ?? []);

  return (
    <div className="accounts-screen">
      <header className="accounts-header">
        <div className="workspace-page-header">
          <h1 className="font-semibold">Accounts</h1>
          <p>Track linked and manual accounts</p>
        </div>
        <div className="accounts-actions">
          <Link
            href="/accounts/connect"
            className="ui-button accounts-connect-link"
          >
            Connect account
          </Link>
        </div>
      </header>

      {accounts === null ? (
        <ErrorState
          title="Accounts are unavailable"
          message="Reload the page to try again. Your accounts are unchanged."
        />
      ) : (
        <>
          <dl className="accounts-metrics" aria-label="Account summary">
            <div>
              <dt>Active accounts</dt>
              <dd>{metrics.total}</dd>
            </div>
            <div>
              <dt>Linked institutions</dt>
              <dd>{metrics.institutions}</dd>
              <dd>Through Plaid</dd>
            </div>
            <div>
              <dt>Need attention</dt>
              <dd>{metrics.attention}</dd>
              <dd>Stale, missing or disconnected</dd>
            </div>
          </dl>

          <p className="accounts-notice" role="status">
            {notice}
          </p>

          {accounts.length ? (
            <div className="accounts-groups">
              {groupByCountry(accounts).map(({ country, accounts: group }) => (
                <section
                  key={country}
                  className="accounts-country"
                  aria-label={country}
                >
                  <h2>{country}</h2>
                  <ul>
                    {group.map((account) => (
                      <AccountRow
                        key={account.id}
                        account={account}
                        onAction={setAction}
                      />
                    ))}
                  </ul>
                  {country === "India" && (
                    <p className="accounts-note">
                      Import a statement to update balances.
                    </p>
                  )}
                </section>
              ))}
            </div>
          ) : (
            <EmptyState
              title="No active accounts"
              message="Connect a bank or add a manual account to get started."
            />
          )}

          <div className="accounts-footer">
            <Button
              className="accounts-secondary"
              id="add-manual-account"
              ref={addButton}
              onClick={() => setAction({ kind: "add" })}
            >
              Add manual account
            </Button>
          </div>
        </>
      )}
      <dialog
        ref={dialog}
        className="accounts-dialog"
        aria-labelledby="account-dialog-title"
        onClose={() => setAction(null)}
      >
        {action && (
          <>
            <h2 id="account-dialog-title">{titles[action.kind]}</h2>
            {action.kind === "add" ? (
              <AddAccountForm today={today} onDone={finish} onCancel={close} />
            ) : action.kind === "edit" ? (
              <RenameAccountForm
                account={action.account}
                onDone={finish}
                onCancel={close}
              />
            ) : (
              <ArchiveAccount
                account={action.account}
                onDone={finish}
                onCancel={close}
              />
            )}
          </>
        )}
      </dialog>
    </div>
  );
}

function AccountRow({
  account,
  onAction,
}: {
  account: AccountSummary;
  onAction: (action: DialogAction) => void;
}) {
  const note = accountNote(account);
  return (
    <li className="accounts-row">
      <div>
        <h3>{account.name}</h3>
        <p
          className={
            note.attention ? "accounts-note accounts-failed" : "accounts-note"
          }
        >
          {note.text}
        </p>
        {needsReconnect(account) && (
          <Link
            href="/accounts/connect"
            className="accounts-reconnect"
            aria-label={`Reconnect ${account.institution ?? account.name}`}
          >
            Reconnect
          </Link>
        )}
      </div>
      <strong className="accounts-balance">
        <Money
          amount={account.balance.amount}
          currency={account.currency}
          showCurrencyCode={false}
        />
      </strong>
      {account.source === "manual" && (
        <details className="accounts-row-menu">
          <summary aria-label={`Actions for ${account.name}`}>···</summary>
          <div className="accounts-row-options">
            <Button
              className="accounts-secondary"
              aria-label={`Rename ${account.name}`}
              onClick={() => onAction({ kind: "edit", account })}
            >
              Rename
            </Button>
            <Button
              className="accounts-secondary"
              aria-label={`Archive ${account.name}`}
              onClick={() => onAction({ kind: "archive", account })}
            >
              Archive
            </Button>
          </div>
        </details>
      )}
    </li>
  );
}

type FormProps = {
  onDone: (message: string) => void;
  onCancel: () => void;
};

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

function Failure({ message }: { message: string }) {
  return message ? (
    <p className="accounts-failed" role="alert">
      {message}
    </p>
  ) : null;
}

function AddAccountForm({
  today,
  onDone,
  onCancel,
}: FormProps & { today: string }) {
  const { pending, errors, setErrors, failure, save } = useSave(onDone);
  const form = useRef<HTMLFormElement>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const input = {
      name: data.get("name"),
      kind: data.get("kind"),
      currency: data.get("currency"),
      openingBalance: data.get("openingBalance"),
      openedOn: data.get("openedOn"),
    };
    const parsed = parseManualAccount(input, today);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      const first = Object.keys(parsed.errors)[0];
      form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setErrors({});
    save(() => createManualAccount(parsed.input), "Account added.");
  }

  return (
    <form
      ref={form}
      className="accounts-form"
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      <TextField
        name="name"
        label="Account name"
        error={errors.name}
        required
        maxLength={200}
      />
      <div className="ui-field">
        <label htmlFor="account-kind">Type</label>
        <select
          id="account-kind"
          className="ui-input"
          name="kind"
          defaultValue="asset"
        >
          <option value="asset">Asset, such as cash or savings</option>
          <option value="liability">Liability, such as a loan or card</option>
        </select>
      </div>
      <div className="ui-field">
        <label htmlFor="account-currency">Currency</label>
        <select
          id="account-currency"
          className="ui-input"
          name="currency"
          defaultValue="USD"
        >
          <option value="USD">USD</option>
          <option value="INR">INR</option>
        </select>
      </div>
      <TextField
        name="openingBalance"
        label="Opening balance"
        inputMode="decimal"
        maxLength={30}
        required
        error={errors.openingBalance}
        hint="For a liability, enter the amount owed as a positive number."
      />
      <div className="ui-field">
        <label htmlFor="account-opened-on">Opened on</label>
        <input
          id="account-opened-on"
          className="ui-input"
          name="openedOn"
          type="date"
          max={today}
          defaultValue={today}
          required
          aria-invalid={errors.openedOn ? true : undefined}
          aria-describedby={
            errors.openedOn ? "account-opened-on-error" : undefined
          }
        />
        {errors.openedOn && (
          <p id="account-opened-on-error" className="ui-field-error">
            {errors.openedOn}
          </p>
        )}
      </div>
      <Failure message={failure} />
      <div className="accounts-actions">
        <Button className="accounts-secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save account"}
        </Button>
      </div>
    </form>
  );
}

function RenameAccountForm({
  account,
  onDone,
  onCancel,
}: FormProps & { account: AccountSummary }) {
  const { pending, errors, setErrors, failure, save } = useSave(onDone);
  const nameInput = useRef<HTMLInputElement>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseName(new FormData(event.currentTarget).get("name"));
    if (!parsed.ok) {
      setErrors(parsed.errors);
      nameInput.current?.focus();
      return;
    }
    setErrors({});
    save(
      () => renameManualAccount(account.id, parsed.name),
      "Account renamed.",
    );
  }

  return (
    <form
      className="accounts-form"
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      <TextField
        ref={nameInput}
        name="name"
        label="Account name"
        defaultValue={account.name}
        error={errors.name}
        required
        maxLength={200}
      />
      <Failure message={failure} />
      <div className="accounts-actions">
        <Button className="accounts-secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save name"}
        </Button>
      </div>
    </form>
  );
}

function ArchiveAccount({
  account,
  onDone,
  onCancel,
}: FormProps & { account: AccountSummary }) {
  const { pending, failure, save } = useSave(onDone);
  return (
    <div className="accounts-form" aria-busy={pending}>
      <p>
        Archive {account.name} and remove it from active accounts? Its history
        stays in your reports.
      </p>
      <Failure message={failure} />
      <div className="accounts-actions">
        <Button className="accounts-secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          disabled={pending}
          onClick={() =>
            save(() => archiveManualAccount(account.id), "Account archived.")
          }
        >
          {pending ? "Archiving…" : "Archive account"}
        </Button>
      </div>
    </div>
  );
}
