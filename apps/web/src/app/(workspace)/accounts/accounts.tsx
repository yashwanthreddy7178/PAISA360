"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { EmptyState } from "../../../components/ui/feedback";
import { Button, TextField } from "../../../components/ui/form";
import { Money } from "../../../components/ui/money";
import { sampleAccounts, type Account } from "./account-fixture";

type DialogAction =
  { kind: "add" } | { kind: "edit" | "archive"; account: Account };

const statusLabels: Record<Account["state"], string> = {
  manual: "Manual",
  synced: "Synced today",
  "sync-failed": "Sync failed",
  disconnected: "Disconnected",
};

const titles: Record<DialogAction["kind"], string> = {
  add: "Add manual account",
  edit: "Edit manual account",
  archive: "Archive account",
};

const decimalPattern = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

export function Accounts() {
  const [accounts, setAccounts] = useState(sampleAccounts);
  const [action, setAction] = useState<DialogAction | null>(null);
  const [notice, setNotice] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (action && !dialog.current?.open) dialog.current?.showModal();
  }, [action]);

  function open(nextAction: DialogAction) {
    setAction(nextAction);
  }

  function finish(message: string) {
    setNotice(message);
    dialog.current?.close();
  }

  function save(account: Account) {
    setAccounts((current) =>
      action?.kind === "edit"
        ? current.map((item) => (item.id === account.id ? account : item))
        : [...current, account],
    );
    finish(action?.kind === "edit" ? "Account updated." : "Account added.");
  }

  function archive(account: Account) {
    setAccounts((current) => current.filter(({ id }) => id !== account.id));
    finish("Account archived.");
    addButton.current?.focus();
  }

  const close = () => dialog.current?.close();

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

      <dl className="accounts-metrics" aria-label="Account summary">
        <div>
          <dt>Available cash</dt>
          <dd>
            <Money amount="8450.00" currency="USD" showCurrencyCode={false} />
          </dd>
          <dd>USD equivalent</dd>
        </div>
        <div>
          <dt>Linked institutions</dt>
          <dd>
            {
              new Set(
                accounts
                  .filter(
                    (account) =>
                      account.institution && account.state !== "disconnected",
                  )
                  .map((account) => account.institution),
              ).size
            }
          </dd>
          <dd>Plaid · Sandbox</dd>
        </div>
        <div>
          <dt>Manual accounts</dt>
          <dd>
            {accounts.filter((account) => account.state === "manual").length}
          </dd>
        </div>
      </dl>

      <p className="accounts-notice" role="status">
        {notice}
      </p>

      {accounts.length ? (
        <div className="accounts-groups">
          {(["United States", "India"] as const).map((country) => {
            const group = accounts.filter(({ currency }) =>
              country === "India" ? currency === "INR" : currency === "USD",
            );
            return (
              group.length > 0 && (
                <section
                  key={country}
                  className="accounts-country"
                  aria-label={country}
                >
                  <h2>{country}</h2>
                  <ul>
                    {group.map((account) => (
                      <li key={account.id} className="accounts-row">
                        <div>
                          <h3>{account.name}</h3>
                          <p
                            className={
                              account.state === "sync-failed"
                                ? "accounts-note accounts-failed"
                                : "accounts-note"
                            }
                          >
                            {account.state === "manual"
                              ? (account.detail ?? "Manual")
                              : (account.detail ?? "Plaid · Sandbox")}
                            {account.state !== "manual" &&
                              ` · ${statusLabels[account.state]}`}
                          </p>
                        </div>
                        <strong className="accounts-balance">
                          <Money
                            amount={account.balance}
                            currency={account.currency}
                            showCurrencyCode={false}
                          />
                        </strong>
                        {account.state === "manual" && (
                          <details className="accounts-row-menu">
                            <summary aria-label={`Actions for ${account.name}`}>
                              ···
                            </summary>
                            <div className="accounts-row-options">
                              <Button
                                className="accounts-secondary"
                                aria-label={`Edit ${account.name}`}
                                onClick={() => open({ kind: "edit", account })}
                              >
                                Edit
                              </Button>
                              <Button
                                className="accounts-secondary"
                                aria-label={`Archive ${account.name}`}
                                onClick={() =>
                                  open({ kind: "archive", account })
                                }
                              >
                                Archive
                              </Button>
                            </div>
                          </details>
                        )}
                      </li>
                    ))}
                  </ul>
                  {country === "India" && (
                    <p className="accounts-note">
                      Import a statement to update balances.
                    </p>
                  )}
                </section>
              )
            );
          })}
        </div>
      ) : (
        <EmptyState
          title="No active accounts"
          message="Add a manual account to get started."
        />
      )}

      <div className="accounts-footer">
        <Button
          className="accounts-secondary"
          id="add-manual-account"
          ref={addButton}
          onClick={() => open({ kind: "add" })}
        >
          Add manual account
        </Button>
      </div>
      <dialog
        ref={dialog}
        className="accounts-dialog"
        aria-labelledby="account-dialog-title"
        onClose={() => setAction(null)}
      >
        {action && (
          <>
            <h2 id="account-dialog-title">{titles[action.kind]}</h2>
            {action.kind === "add" || action.kind === "edit" ? (
              <AccountForm
                account={"account" in action ? action.account : undefined}
                onSave={save}
                onCancel={close}
              />
            ) : (
              <div className="accounts-form">
                <p>
                  Archive {action.account.name} and remove it from active
                  accounts?
                </p>
                <div className="accounts-actions">
                  <Button className="accounts-secondary" onClick={close}>
                    Cancel
                  </Button>
                  <Button onClick={() => archive(action.account)}>
                    Archive account
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </dialog>
    </div>
  );
}

function AccountForm({
  account,
  onSave,
  onCancel,
}: {
  account?: Account;
  onSave: (account: Account) => void;
  onCancel: () => void;
}) {
  const [errors, setErrors] = useState<{ name?: string; balance?: string }>({});
  const nameInput = useRef<HTMLInputElement>(null);
  const balanceInput = useRef<HTMLInputElement>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    const currency = form.get("currency") === "INR" ? "INR" : "USD";
    const balance = String(form.get("balance") ?? "").trim();
    const nameError = name ? undefined : "Enter an account name.";
    const balanceError =
      balance && !decimalPattern.test(balance)
        ? "Use a decimal amount such as 125.00."
        : undefined;
    if (nameError || balanceError) {
      setErrors({ name: nameError, balance: balanceError });
      (nameError ? nameInput : balanceInput).current?.focus();
      return;
    }
    onSave({
      id: account?.id ?? crypto.randomUUID(),
      name,
      currency,
      balance: balance || null,
      state: "manual",
    });
  }

  return (
    <form className="accounts-form" onSubmit={submit} noValidate>
      <TextField
        ref={nameInput}
        name="name"
        label="Account name"
        defaultValue={account?.name}
        error={errors.name}
        required
        maxLength={60}
      />
      <div className="ui-field">
        <label htmlFor="account-currency">Currency</label>
        <select
          id="account-currency"
          className="ui-input"
          name="currency"
          defaultValue={account?.currency ?? "USD"}
        >
          <option value="USD">USD</option>
          <option value="INR">INR</option>
        </select>
      </div>
      <TextField
        ref={balanceInput}
        name="balance"
        label="Balance (optional)"
        defaultValue={account?.balance ?? ""}
        inputMode="decimal"
        maxLength={30}
        error={errors.balance}
        hint="Leave blank when the balance is unavailable."
      />
      <div className="accounts-actions">
        <Button className="accounts-secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit">Save account</Button>
      </div>
    </form>
  );
}
