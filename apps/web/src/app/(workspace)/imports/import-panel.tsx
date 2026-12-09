"use client";

import Link from "next/link";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { SelectField } from "@/components/fields";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Money } from "@/components/money";
import {
  type ConfirmResult,
  type PreviewResult,
  confirmImport,
  previewImport,
} from "./actions";
import {
  type ImportInput,
  type ImportKind,
  type SchedulePreview,
  type StatementPreview,
  type Target,
  canConfirm,
  fileProblem,
  formats,
  toBase64,
} from "./import-view";
import styles from "./imports.module.css";

const SHOWN_ROWS = 100;

async function attempt<T extends PreviewResult | ConfirmResult>(
  run: () => Promise<T>,
): Promise<T | { ok: false; message: string }> {
  try {
    return await run();
  } catch {
    return {
      ok: false,
      message:
        "Imports are unavailable right now, so nothing was saved. Try again.",
    };
  }
}

export function ImportPanel({
  accounts,
  debts,
}: {
  accounts: Target[] | null;
  debts: Target[] | null;
}) {
  const [kind, setKind] = useState<ImportKind>("statement");
  const [input, setInput] = useState<ImportInput | null>(null);
  const [preview, setPreview] = useState<
    StatementPreview | SchedulePreview | null
  >(null);
  const [reviewed, setReviewed] = useState(false);
  const [message, setMessage] = useState<{
    text: string;
    error: boolean;
  } | null>(null);
  const [done, setDone] = useState<{ text: string; href?: string } | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  const targets = kind === "statement" ? accounts : debts;
  const targetName = (id: string) =>
    targets?.find((target) => target.id === id)?.name;

  function reset(next: ImportKind = kind) {
    setKind(next);
    setInput(null);
    setPreview(null);
    setReviewed(false);
    setMessage(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDone(null);
    const form = new FormData(event.currentTarget);
    const target = String(form.get("target") ?? "");
    const file = fileInput.current?.files?.[0];
    if (!target || !file) {
      setMessage({ text: "Choose where to import and a file.", error: true });
      return;
    }
    const problem = fileProblem(kind, file.name, file.size);
    if (problem) {
      setMessage({ text: problem, error: true });
      return;
    }
    const next: ImportInput = file.name.toLowerCase().endsWith(".pdf")
      ? {
          kind,
          target,
          filename: file.name,
          pdfBase64: toBase64(new Uint8Array(await file.arrayBuffer())),
        }
      : { kind, target, filename: file.name, csvText: await file.text() };
    setMessage(null);
    startTransition(async () => {
      const result = await attempt(() => previewImport(next));
      if (!result.ok) {
        setPreview(null);
        setMessage({ text: result.message, error: true });
        return;
      }
      setInput(next);
      setPreview(result.preview);
      setReviewed(false);
    });
  }

  function confirm() {
    if (!input || !preview) return;
    startTransition(async () => {
      const result = await attempt(() =>
        confirmImport(input, preview.fingerprint, reviewed),
      );
      if (!result.ok) {
        setMessage({ text: result.message, error: true });
        return;
      }
      const name = targetName(input.target) ?? "the account";
      reset();
      if (fileInput.current) fileInput.current.value = "";
      if (input.kind === "statement") {
        setDone(
          result.imported === 0
            ? {
                text: `Nothing new: this statement was already imported into ${name}.`,
              }
            : {
                text: `Imported ${result.imported} ${result.imported === 1 ? "transaction" : "transactions"} into ${name}.`,
                href: `/transactions?account=${input.target}`,
              },
        );
      } else {
        setDone({
          text:
            result.imported === 0
              ? `Nothing new: this schedule was already saved for ${name}.`
              : `Saved ${result.imported} scheduled ${result.imported === 1 ? "payment" : "payments"} for ${name}.`,
        });
      }
    });
  }

  return (
    <section className={`feature-card feature-panel ${styles.importPanel}`}>
      <h2>Import financial records</h2>
      <form
        className={styles.form}
        onSubmit={submit}
        noValidate
        aria-busy={pending}
      >
        <FieldSet className={styles.kinds}>
          <FieldLegend variant="label">What are you importing?</FieldLegend>
          <RadioGroup
            name="kind"
            value={kind}
            onValueChange={(option) => reset(option as ImportKind)}
          >
            {(Object.keys(formats) as ImportKind[]).map((option) => (
              <Field key={option} orientation="horizontal">
                <RadioGroupItem id={`import-kind-${option}`} value={option} />
                <FieldLabel htmlFor={`import-kind-${option}`}>
                  {formats[option].label}
                </FieldLabel>
              </Field>
            ))}
          </RadioGroup>
        </FieldSet>
        {targets === null ? (
          <p role="alert">
            {kind === "statement" ? "Accounts" : "Debts"} are unavailable right
            now. Reload the page to try again.
          </p>
        ) : targets.length === 0 ? (
          <p>
            {kind === "statement" ? (
              <>
                Statements import into an active manual account.{" "}
                <Button asChild variant="link" className="h-auto p-0">
                  <Link href="/accounts#add-manual-account">
                    Add a manual account
                  </Link>
                </Button>{" "}
                first.
              </>
            ) : (
              <>
                Repayment schedules attach to a stored debt.{" "}
                <Button asChild variant="link" className="h-auto p-0">
                  <Link href="/debts#add-debt">Add a debt</Link>
                </Button>{" "}
                first.
              </>
            )}
          </p>
        ) : (
          <>
            <SelectField
              key={kind}
              label={kind === "statement" ? "Import into" : "Debt"}
              name="target"
              onChange={() => reset()}
            >
              {targets.map(({ id, name, currency }) => (
                <option key={id} value={id}>
                  {name} ({currency})
                </option>
              ))}
            </SelectField>
            <Field>
              <FieldLabel htmlFor="import-file">File</FieldLabel>
              <Input
                id="import-file"
                ref={fileInput}
                type="file"
                name="file"
                accept={formats[kind].accept}
                aria-describedby="import-file-hint"
                onChange={() => {
                  setPreview(null);
                  setMessage(null);
                }}
              />
              <FieldDescription id="import-file-hint">
                {kind === "statement" ? "CSV" : "CSV or text PDF"}, up to 256
                KB. The first row must be <code>{formats[kind].header}</code>
                {kind === "schedule" && ", ending with a TOTAL row"}.
              </FieldDescription>
            </Field>
            <Button type="submit" disabled={pending}>
              {pending && !preview ? "Reading…" : "Preview"}
            </Button>
          </>
        )}
      </form>
      <p>Nothing is saved until you confirm the preview.</p>
      {message && (
        <p className={message.error ? styles.error : undefined} role="alert">
          {message.text}
        </p>
      )}
      {done && (
        <p role="status">
          {done.text}{" "}
          {done.href && (
            <Button asChild variant="link" className="h-auto p-0">
              <Link href={done.href}>View transactions</Link>
            </Button>
          )}
        </p>
      )}
      {preview && input && (
        <PreviewTable
          kind={input.kind}
          preview={preview}
          reviewed={reviewed}
          onReview={setReviewed}
          onConfirm={confirm}
          pending={pending}
          currency={targets?.find(({ id }) => id === input.target)?.currency}
        />
      )}
    </section>
  );
}

function PreviewTable({
  kind,
  preview,
  reviewed,
  onReview,
  onConfirm,
  pending,
  currency,
}: {
  kind: ImportKind;
  preview: StatementPreview | SchedulePreview;
  reviewed: boolean;
  onReview: (reviewed: boolean) => void;
  onConfirm: () => void;
  pending: boolean;
  currency?: string;
}) {
  const review =
    "fields_to_review" in preview &&
    (preview.fields_to_review?.length ?? 0) > 0;
  const money = (amount: string) =>
    currency === "USD" || currency === "INR" ? (
      <Money amount={amount} currency={currency} showCurrencyCode={false} />
    ) : (
      amount
    );
  return (
    <div className={styles.preview} aria-labelledby="import-preview-heading">
      <h3 id="import-preview-heading">Preview</h3>
      <p role="status">
        {preview.rows.length} {preview.rows.length === 1 ? "row" : "rows"} ready
        {preview.errors.length > 0 &&
          `, ${preview.errors.length} ${preview.errors.length === 1 ? "row" : "rows"} with errors`}
        .
      </p>
      {preview.duplicate && (
        <p className={styles.error}>
          This file was already imported, so there is nothing new to save.
        </p>
      )}
      {preview.errors.length > 0 && (
        <>
          <p className={styles.error}>
            Fix these rows and preview the file again:
          </p>
          <ul className={styles.errors}>
            {preview.errors.map(({ line, message }) => (
              <li key={`${line}:${message}`}>
                Line {line}: {message}
              </li>
            ))}
          </ul>
        </>
      )}
      {preview.rows.length > 0 && (
        <table className={styles.table}>
          <caption className="sr-only">Rows to import</caption>
          <thead>
            {kind === "statement" ? (
              <tr>
                <th scope="col">Line</th>
                <th scope="col">Date</th>
                <th scope="col">Type</th>
                <th scope="col">Merchant</th>
                <th scope="col">Amount</th>
              </tr>
            ) : (
              <tr>
                <th scope="col">Due date</th>
                <th scope="col">EMI</th>
                <th scope="col">Principal</th>
                <th scope="col">Interest</th>
              </tr>
            )}
          </thead>
          <tbody>
            {"transaction" in (preview.rows[0] ?? {})
              ? (preview as StatementPreview).rows
                  .slice(0, SHOWN_ROWS)
                  .map((row) => (
                    <tr key={row.line}>
                      <td>{row.line}</td>
                      <td>{row.transaction.effective_date}</td>
                      <td>
                        {row.transaction.kind === "income"
                          ? "Income"
                          : "Spending"}
                      </td>
                      <td>{row.transaction.merchant}</td>
                      <td>{money(row.transaction.amount)}</td>
                    </tr>
                  ))
              : (preview as SchedulePreview).rows
                  .slice(0, SHOWN_ROWS)
                  .map((row) => (
                    <tr key={row.due_date}>
                      <td>{row.due_date}</td>
                      <td>{money(row.emi)}</td>
                      <td>{money(row.principal)}</td>
                      <td>{money(row.interest)}</td>
                    </tr>
                  ))}
          </tbody>
        </table>
      )}
      {preview.rows.length > SHOWN_ROWS && (
        <p>And {preview.rows.length - SHOWN_ROWS} more rows.</p>
      )}
      {review && (
        <Field orientation="horizontal" className={styles.review}>
          <Checkbox
            id="import-reviewed"
            checked={reviewed}
            onCheckedChange={(checked) => onReview(checked === true)}
          />
          <FieldLabel htmlFor="import-reviewed">
            I compared every value above with the PDF.
          </FieldLabel>
        </Field>
      )}
      <Button
        disabled={pending || !canConfirm(preview, reviewed)}
        onClick={onConfirm}
      >
        {pending ? "Saving…" : "Confirm import"}
      </Button>
    </div>
  );
}
