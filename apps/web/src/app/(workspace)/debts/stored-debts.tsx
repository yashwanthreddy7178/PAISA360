"use client";

import { useRef, type FormEvent, type ReactNode } from "react";
import { DateField, SelectField, TextField } from "@/components/fields";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChevronDownIcon, MoreHorizontalIcon } from "lucide-react";
import {
  Failure as FailureText,
  PageDialog,
  useDialog,
  useSave as useActionSave,
} from "@/components/editing";
import { EmptyState, ErrorState } from "@/components/feedback";
import { Button } from "@/components/ui/button";
import { Money } from "@/components/money";
import { Panel } from "@/components/page-layout";
import { DialogFooter } from "@/components/ui/dialog";
import { trimDecimal } from "../../../lib/decimal";
import {
  createDebt,
  recordDebtRate,
  setDebtClosed,
  updateDebt,
} from "./actions";
import {
  type FieldErrors,
  type StoredDebt,
  failureMessages,
  parseDebt,
  parseDebtChanges,
  parseRateChange,
  rateToPercent,
} from "./debt-view";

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

const useSave = (onDone: (message: string) => void) =>
  useActionSave<FieldErrors>(onDone, failureMessages);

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
  const {
    editing: action,
    notice,
    setNotice,
    open: openDialog,
    close,
    finish,
    dialog,
  } = useDialog<DialogAction>();
  const reopen = useSave(setNotice);
  const open = debts?.filter((debt) => !debt.closed_on) ?? [];
  const closed = debts?.filter((debt) => debt.closed_on) ?? [];

  return (
    <Panel
      title="Stored debts"
      titleId="stored-debts-heading"
      className="items-stretch gap-4"
    >
      {debts === null ? (
        <ErrorState
          title="Debts are unavailable"
          message="Reload the page to try again. Your debts are unchanged."
        />
      ) : (
        <>
          <p role="status" className="text-sm text-muted-foreground">
            {notice}
          </p>
          {reopen.failure && <FailureText message={reopen.failure} />}
          {open.length ? (
            <ul>
              {open.map((debt) => (
                <DebtRow
                  key={debt.id}
                  debt={debt}
                  account={debt.account_id && accountNames[debt.account_id]}
                >
                  {/* Not modal: a modal menu that opens a dialog can leave the
                      page unclickable. */}
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Actions for ${debt.name}`}
                      >
                        <MoreHorizontalIcon aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        aria-label={`Edit ${debt.name}`}
                        onSelect={() => openDialog({ kind: "edit", debt })}
                      >
                        Edit
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        aria-label={`Record a rate change for ${debt.name}`}
                        onSelect={() => openDialog({ kind: "rate", debt })}
                      >
                        Rate change
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        aria-label={`Close ${debt.name}`}
                        onSelect={() => openDialog({ kind: "close", debt })}
                      >
                        Close
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </DebtRow>
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No debts yet"
              message="Add a loan or card to import its repayment schedule and start a forecast from it."
            />
          )}
          <div className="flex justify-end">
            <Button id="add-debt" onClick={() => openDialog({ kind: "add" })}>
              Add a debt
            </Button>
          </div>
          {closed.length > 0 && (
            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button variant="ghost" className="group">
                  Closed debts ({closed.length})
                  <ChevronDownIcon
                    aria-hidden="true"
                    className="transition-transform group-data-[state=open]:rotate-180"
                  />
                </Button>
              </CollapsibleTrigger>
              {/* Kept in the page while closed, so reopening stays one step. */}
              <CollapsibleContent
                forceMount
                className="data-[state=closed]:hidden"
              >
                <ul>
                  {closed.map((debt) => (
                    <DebtRow
                      key={debt.id}
                      debt={debt}
                      account={debt.account_id && accountNames[debt.account_id]}
                    >
                      <Button
                        variant="outline"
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
              </CollapsibleContent>
            </Collapsible>
          )}
        </>
      )}
      <PageDialog dialog={dialog} title={action ? titles[action.kind] : ""}>
        {action && (
          <>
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
      </PageDialog>
    </Panel>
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
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 border-b py-4">
      <div>
        <h3 className="font-medium wrap-anywhere">{debt.name}</h3>
        <p className="text-sm text-muted-foreground">
          {debt.currency} · {debt.term_months}{" "}
          {debt.term_months === 1 ? "month" : "months"} from{" "}
          {showDate(debt.originated_on)}
          {debt.closed_on && ` · Closed ${showDate(debt.closed_on)}`}
          {account && ` · Linked to ${account}`}
        </p>
        <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-2 [&_dt]:text-[13px] [&_dt]:text-muted-foreground">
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
  return <FailureText message={message} />;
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
    <DialogFooter>
      <Button variant="outline" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : label}
      </Button>
    </DialogFooter>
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
      className="grid gap-3"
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
      <SelectField label="Currency" name="currency" defaultValue="USD">
        <option value="USD">USD</option>
        <option value="INR">INR</option>
      </SelectField>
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
      <SelectField
        label="Linked account (optional)"
        name="accountId"
        defaultValue=""
        error={errors.accountId}
      >
        <option value="">No linked account</option>
        {accounts.map(({ id, name, currency }) => (
          <option key={id} value={id}>
            {name} ({currency})
          </option>
        ))}
      </SelectField>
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
      className="grid gap-3"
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
      className="grid gap-3"
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      <p>
        The new rate for {debt.name} applies from the date you choose. Saving a
        date that already has a rate replaces it.
      </p>
      {debt.rates.length > 0 && (
        <ul className="list-disc ps-5 text-sm" aria-label="Rate history">
          {debt.rates.map((rate) => (
            <li key={rate.effective_from}>
              From {showDate(rate.effective_from)}:{" "}
              {rateToPercent(rate.annual_rate)}%
            </li>
          ))}
        </ul>
      )}
      <DateField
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
    <div className="grid gap-3" aria-busy={pending}>
      <p>
        Close {debt.name}? It leaves your active debts and takes no new
        repayment schedules. Its rates and imported schedules are kept, and you
        can reopen it later.
      </p>
      <Failure message={failure} />
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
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
      </DialogFooter>
    </div>
  );
}
