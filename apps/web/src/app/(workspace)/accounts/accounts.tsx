"use client";

import Link from "next/link";
import { useRef, type FormEvent } from "react";
import {
  Failure as FailureText,
  PageDialog,
  useDialog,
  useSave as useActionSave,
} from "@/components/editing";
import { EmptyState, ErrorState } from "@/components/feedback";
import { DateField, SelectField } from "@/components/fields";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MoreHorizontalIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/fields";
import { Money } from "@/components/money";
import {
  type AccountSummary,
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

export function Accounts({
  accounts,
  today,
}: {
  accounts: AccountSummary[] | null;
  today: string;
}) {
  const {
    editing: action,
    notice,
    open: setAction,
    close,
    finish: finishDialog,
    dialog,
  } = useDialog<DialogAction>();
  const addButton = useRef<HTMLButtonElement>(null);
  // After a save, focus moves to the Add button: archiving removes the row that opened
  // the dialog. Cancelling returns focus to the opener.
  const saved = useRef(false);

  function finish(message: string) {
    saved.current = true;
    finishDialog(message);
  }
  const metrics = accountMetrics(accounts ?? []);

  return (
    <div className="accounts-screen">
      <header className="accounts-header">
        <div className="workspace-page-header">
          <h1 className="font-semibold">Accounts</h1>
          <p>Track linked and manual accounts</p>
        </div>
        <div className="accounts-actions">
          <Button asChild>
            <Link href="/accounts/connect">Connect account</Link>
          </Button>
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
              variant="outline"
              id="add-manual-account"
              ref={addButton}
              onClick={() => setAction({ kind: "add" })}
            >
              Add manual account
            </Button>
          </div>
        </>
      )}
      <PageDialog
        dialog={dialog}
        title={action ? titles[action.kind] : ""}
        onCloseAutoFocus={(event) => {
          if (!saved.current) return;
          saved.current = false;
          event.preventDefault();
          addButton.current?.focus();
        }}
      >
        {action && (
          <>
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
      </PageDialog>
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
          <Button asChild variant="link" className="h-auto px-0">
            <Link
              href="/accounts/connect"
              aria-label={`Reconnect ${account.institution ?? account.name}`}
            >
              Reconnect
            </Link>
          </Button>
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
        // Not modal: a modal menu that opens a dialog can leave the page unclickable.
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Actions for ${account.name}`}
            >
              <MoreHorizontalIcon aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              aria-label={`Rename ${account.name}`}
              onSelect={() => onAction({ kind: "edit", account })}
            >
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              aria-label={`Archive ${account.name}`}
              onSelect={() => onAction({ kind: "archive", account })}
            >
              Archive
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}

type FormProps = {
  onDone: (message: string) => void;
  onCancel: () => void;
};

const useSave = (onDone: (message: string) => void) =>
  useActionSave<FieldErrors>(onDone, failureMessages);

function Failure({ message }: { message: string }) {
  return <FailureText message={message} />;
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
      <SelectField label="Type" name="kind" defaultValue="asset">
        <option value="asset">Asset, such as cash or savings</option>
        <option value="liability">Liability, such as a loan or card</option>
      </SelectField>
      <SelectField label="Currency" name="currency" defaultValue="USD">
        <option value="USD">USD</option>
        <option value="INR">INR</option>
      </SelectField>
      <TextField
        name="openingBalance"
        label="Opening balance"
        inputMode="decimal"
        maxLength={30}
        required
        error={errors.openingBalance}
        hint="For a liability, enter the amount owed as a positive number."
      />
      <DateField
        label="Opened on"
        name="openedOn"
        max={today}
        defaultValue={today}
        error={errors.openedOn}
      />
      <Failure message={failure} />
      <div className="accounts-actions">
        <Button variant="outline" onClick={onCancel}>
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
        <Button variant="outline" onClick={onCancel}>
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
        <Button variant="outline" onClick={onCancel}>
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
