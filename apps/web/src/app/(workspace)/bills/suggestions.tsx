"use client";

import type { components } from "@paisa360/api-client";
import { useState, type FormEvent } from "react";
import {
  DateField,
  Failure,
  SelectField,
  useDialog,
  useSave as useActionSave,
} from "../../../components/ui/editing";
import { Button, TextField } from "../../../components/ui/form";
import { Money } from "../../../components/ui/money";
import { trimDecimal } from "../../../lib/decimal";
import { acceptSuggestion, dismissSuggestion } from "./actions";
import {
  type FieldErrors,
  failureMessages,
  parseAcceptance,
} from "./suggestion-edit";
import styles from "./bills.module.css";

type Suggestion = components["schemas"]["Suggestion"];

const useSave = (onDone: (message: string) => void) =>
  useActionSave<FieldErrors>(onDone, failureMessages);

/** Expenses that repeat, from past charges, to track as bills or dismiss. */
export function BillSuggestions({
  suggestions,
  accountNames,
}: {
  suggestions: Suggestion[] | null;
  accountNames: Record<string, string>;
}) {
  const {
    editing: tracking,
    notice,
    setNotice,
    open: track,
    close,
    finish,
    dialog,
  } = useDialog<Suggestion>();
  const dismissal = useSave(setNotice);

  function dismiss(item: Suggestion) {
    setNotice("");
    dismissal.save(
      () => dismissSuggestion(item.account_id, item.merchant),
      `${item.merchant} won't be suggested again.`,
    );
  }

  return (
    <section className={styles.panel} aria-labelledby="suggestions-heading">
      <h2 id="suggestions-heading">Suggestions to review</h2>
      <p>
        These repeat in your past charges. Track one as a bill to get reminders
        and see it in the payment calendar.
      </p>
      <p role="status">{notice}</p>
      <Failure message={dismissal.failure} className={styles.failed} />
      {suggestions === null ? (
        <p role="alert">Suggestions are unavailable right now.</p>
      ) : suggestions.length === 0 ? (
        <p>No new suggestions.</p>
      ) : (
        <ul className={styles.list}>
          {suggestions.map((item) => (
            <li key={`${item.account_id}:${item.merchant}`}>
              <p>
                <strong>{item.merchant}</strong> ·{" "}
                <Money amount={item.amount} currency={item.currency} /> · next
                around {item.next_on}
                {accountNames[item.account_id] &&
                  ` · ${accountNames[item.account_id]}`}
              </p>
              <div className={styles.actions}>
                <Button
                  disabled={dismissal.pending}
                  aria-label={`Track ${item.merchant} as a bill`}
                  onClick={() => track(item)}
                >
                  Track as a bill
                </Button>
                <Button
                  disabled={dismissal.pending}
                  aria-label={`Dismiss ${item.merchant}`}
                  onClick={() => dismiss(item)}
                >
                  Dismiss
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <dialog
        {...dialog}
        className={styles.dialog}
        aria-labelledby="suggestion-dialog-title"
      >
        {tracking && (
          <>
            <h2 id="suggestion-dialog-title">
              Track {tracking.merchant} as a bill
            </h2>
            <TrackForm suggestion={tracking} onDone={finish} onCancel={close} />
          </>
        )}
      </dialog>
    </section>
  );
}

function TrackForm({
  suggestion,
  onDone,
  onCancel,
}: {
  suggestion: Suggestion;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const { pending, errors, setErrors, failure, save } = useSave(onDone);
  // The browser's own zone, which the owner can change.
  const [zone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const parsed = parseAcceptance(
      {
        accountId: suggestion.account_id,
        merchant: suggestion.merchant,
        bill: {
          name: data.get("name"),
          amount: data.get("amount"),
          currency: suggestion.currency,
          firstDueOn: data.get("firstDueOn"),
          recurrence: data.get("recurrence"),
          timeZone: data.get("timeZone"),
          reminderDays: data.get("reminderDays"),
          remindersEnabled: data.get("remindersEnabled") === "on",
        },
      },
      suggestion.currency,
    );
    if (!parsed.ok) {
      setErrors(parsed.errors);
      return;
    }
    setErrors({});
    save(
      () => acceptSuggestion(parsed.value, suggestion.currency),
      `${parsed.value.bill.name} added to your bills.`,
    );
  }

  return (
    <form
      className={styles.dialogForm}
      onSubmit={submit}
      noValidate
      aria-busy={pending}
    >
      <TextField
        name="name"
        label="Bill name"
        maxLength={200}
        defaultValue={suggestion.merchant}
        required
        error={errors.name}
      />
      <TextField
        name="amount"
        label={`Amount (${suggestion.currency})`}
        inputMode="decimal"
        maxLength={30}
        defaultValue={trimDecimal(suggestion.amount)}
        required
        error={errors.amount}
      />
      {errors.currency && <p className="ui-field-error">{errors.currency}</p>}
      <DateField
        label="First due date"
        name="firstDueOn"
        defaultValue={suggestion.next_on}
        hint="Estimated from past charges. Change it to the real due date."
        error={errors.firstDueOn}
      />
      <SelectField
        label="Repeats"
        name="recurrence"
        defaultValue="monthly"
        error={errors.recurrence}
      >
        <option value="monthly">Monthly</option>
        <option value="weekly">Weekly</option>
        <option value="once">Once</option>
      </SelectField>
      <TextField
        name="timeZone"
        label="Time zone"
        maxLength={128}
        defaultValue={zone}
        required
        hint="Reminders follow this time zone."
        error={errors.timeZone}
      />
      <TextField
        name="reminderDays"
        label="Reminder days before the due date"
        inputMode="numeric"
        maxLength={2}
        defaultValue="3"
        required
        error={errors.reminderDays}
      />
      <label className={styles.check}>
        <input type="checkbox" name="remindersEnabled" defaultChecked /> Remind
        me in the app
      </label>
      <Failure message={failure} className={styles.failed} />
      <div className={styles.actions}>
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Add bill"}
        </Button>
      </div>
    </form>
  );
}
