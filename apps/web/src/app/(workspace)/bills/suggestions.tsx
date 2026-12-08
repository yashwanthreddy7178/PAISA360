"use client";

import type { components } from "@paisa360/api-client";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { Button, TextField } from "../../../components/ui/form";
import { Money } from "../../../components/ui/money";
import { trimDecimal } from "../../../lib/decimal";
import { acceptSuggestion, dismissSuggestion } from "./actions";
import {
  type ActionResult,
  type FieldErrors,
  failureMessages,
  parseAcceptance,
} from "./suggestion-edit";
import styles from "./bills.module.css";

type Suggestion = components["schemas"]["Suggestion"];

async function attempt(
  save: () => Promise<ActionResult>,
): Promise<ActionResult> {
  try {
    return await save();
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

/** Expenses that repeat, from past charges, to track as bills or dismiss. */
export function BillSuggestions({
  suggestions,
  accountNames,
}: {
  suggestions: Suggestion[] | null;
  accountNames: Record<string, string>;
}) {
  const [tracking, setTracking] = useState<Suggestion | null>(null);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [pending, startTransition] = useTransition();
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (tracking && !dialog.current?.open) dialog.current?.showModal();
  }, [tracking]);

  function track(item: Suggestion) {
    opener.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setNotice("");
    setTracking(item);
  }

  function dismiss(item: Suggestion) {
    setNotice("");
    setFailure("");
    startTransition(async () => {
      const result = await attempt(() =>
        dismissSuggestion(item.account_id, item.merchant),
      );
      if (result.ok) setNotice(`${item.merchant} won't be suggested again.`);
      else setFailure(failureMessages[result.reason]);
    });
  }

  return (
    <section className={styles.panel} aria-labelledby="suggestions-heading">
      <h2 id="suggestions-heading">Suggestions to review</h2>
      <p>
        These repeat in your past charges. Track one as a bill to get reminders
        and see it in the payment calendar.
      </p>
      <p role="status">{notice}</p>
      {failure && (
        <p className={styles.failed} role="alert">
          {failure}
        </p>
      )}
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
                  disabled={pending}
                  aria-label={`Track ${item.merchant} as a bill`}
                  onClick={() => track(item)}
                >
                  Track as a bill
                </Button>
                <Button
                  disabled={pending}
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
        ref={dialog}
        className={styles.dialog}
        aria-labelledby="suggestion-dialog-title"
        onClose={() => {
          setTracking(null);
          if (opener.current?.isConnected) opener.current.focus();
        }}
      >
        {tracking && (
          <>
            <h2 id="suggestion-dialog-title">
              Track {tracking.merchant} as a bill
            </h2>
            <TrackForm
              suggestion={tracking}
              onDone={(message) => {
                setNotice(message);
                dialog.current?.close();
              }}
              onCancel={() => dialog.current?.close()}
            />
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
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState("");
  const ids = { due: useId(), repeats: useId() };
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
    setFailure("");
    startTransition(async () => {
      const result = await attempt(() =>
        acceptSuggestion(parsed.value, suggestion.currency),
      );
      if (result.ok) {
        onDone(`${parsed.value.bill.name} added to your bills.`);
        return;
      }
      setErrors(result.errors ?? {});
      setFailure(failureMessages[result.reason]);
    });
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
      <div className="ui-field">
        <label htmlFor={ids.due}>First due date</label>
        <input
          id={ids.due}
          className="ui-input"
          type="date"
          name="firstDueOn"
          defaultValue={suggestion.next_on}
          required
          aria-invalid={errors.firstDueOn ? true : undefined}
        />
        <p>Estimated from past charges. Change it to the real due date.</p>
        {errors.firstDueOn && (
          <p className="ui-field-error">{errors.firstDueOn}</p>
        )}
      </div>
      <div className="ui-field">
        <label htmlFor={ids.repeats}>Repeats</label>
        <select
          id={ids.repeats}
          className="ui-input"
          name="recurrence"
          defaultValue="monthly"
        >
          <option value="monthly">Monthly</option>
          <option value="weekly">Weekly</option>
          <option value="once">Once</option>
        </select>
        {errors.recurrence && (
          <p className="ui-field-error">{errors.recurrence}</p>
        )}
      </div>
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
      {failure && (
        <p className={styles.failed} role="alert">
          {failure}
        </p>
      )}
      <div className={styles.actions}>
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Add bill"}
        </Button>
      </div>
    </form>
  );
}
