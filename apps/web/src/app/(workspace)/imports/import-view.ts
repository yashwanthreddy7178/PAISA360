// Rules for importing statements and loan schedules. No runtime imports, so the
// browser, the server actions and the web tests all load the same code.
import type { components } from "@paisa360/api-client";

export type StatementPreview = components["schemas"]["Preview"];
export type SchedulePreview = components["schemas"]["SchedulePreview"];
export type DebtSummary = components["schemas"]["DebtSummary"];
export type ImportKind = "statement" | "schedule";
export type Target = { id: string; name: string; currency: string };

/** The API's limit for one file, in bytes. */
export const MAX_BYTES = 256_000;
const MAX_BASE64 = 4 * Math.ceil(MAX_BYTES / 3);
const idPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const base64Pattern = /^[A-Za-z0-9+/]*={0,2}$/;

export const formats: Record<
  ImportKind,
  { label: string; accept: string; header: string }
> = {
  statement: {
    label: "Bank statement",
    accept: ".csv",
    header: "date,amount,currency,kind,merchant",
  },
  schedule: {
    label: "Loan repayment schedule",
    accept: ".csv,.pdf",
    header: "due_date,currency,emi,principal,interest",
  },
};

function extension(name: string) {
  return name.toLowerCase().match(/\.(csv|pdf)$/)?.[1] ?? "";
}

/** Why a chosen file can't be sent, or null if it can. */
export function fileProblem(kind: ImportKind, name: string, size: number) {
  const type = extension(name);
  if (type !== "csv" && !(kind === "schedule" && type === "pdf")) {
    return kind === "statement"
      ? "Choose a CSV file."
      : "Choose a CSV or PDF file.";
  }
  if (size === 0) return "The file is empty.";
  if (size > MAX_BYTES) return "Choose a file of 256 KB or less.";
  return null;
}

/** Base64 for a PDF's bytes, in chunks so large files don't overflow the stack. */
export function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
}

export type ImportInput = {
  kind: ImportKind;
  target: string;
  filename: string;
  csvText?: string;
  pdfBase64?: string;
};

/**
 * Validate untrusted input from the browser and build the API's request body:
 * `account_id` for statements and `debt_id` for schedules.
 */
export function importBody(
  value: unknown,
):
  | { ok: true; kind: ImportKind; body: Record<string, unknown> }
  | { ok: false } {
  if (typeof value !== "object" || value === null) return { ok: false };
  const raw = value as Record<string, unknown>;
  const kind = raw.kind;
  const { target, filename, csvText, pdfBase64 } = raw;
  if (
    (kind !== "statement" && kind !== "schedule") ||
    typeof target !== "string" ||
    !idPattern.test(target) ||
    typeof filename !== "string" ||
    filename.length > 255 ||
    /[\\/\0]/.test(filename)
  ) {
    return { ok: false };
  }
  const type = extension(filename);
  const body: Record<string, unknown> = {
    [kind === "statement" ? "account_id" : "debt_id"]: target,
    filename,
  };
  if (
    type === "csv" &&
    typeof csvText === "string" &&
    pdfBase64 === undefined
  ) {
    if (new TextEncoder().encode(csvText).length > MAX_BYTES)
      return { ok: false };
    body.csv_text = csvText;
  } else if (
    kind === "schedule" &&
    type === "pdf" &&
    typeof pdfBase64 === "string" &&
    csvText === undefined &&
    pdfBase64.length <= MAX_BASE64 &&
    base64Pattern.test(pdfBase64)
  ) {
    body.pdf_base64 = pdfBase64;
  } else {
    return { ok: false };
  }
  return { ok: true, kind, body };
}

/**
 * What to tell the owner when the API rejects a file. The API's error responses
 * carry a status and code but no detail, so a format error names the expected header.
 */
export function failureMessage(status: number | null, kind: ImportKind) {
  if (status === 401)
    return "Your session has ended. Sign in again, then retry.";
  if (status === 404) {
    return "That account or debt isn't available. Reload the page and choose again.";
  }
  if (status === 413) {
    return "The file is too large. Use 256 KB and 1,000 rows or fewer.";
  }
  if (status === 422) {
    return `The file doesn't match the expected format. Its first row must be ${formats[kind].header}${kind === "schedule" ? ", and it must end with a TOTAL row" : ""}.`;
  }
  return "Imports are unavailable right now, so nothing was saved. Try again.";
}

/** A preview can be saved when it has rows, no errors, isn't a repeat and, for a PDF, was reviewed. */
export function canConfirm(
  preview: StatementPreview | SchedulePreview,
  reviewed: boolean,
) {
  const review =
    "fields_to_review" in preview && preview.fields_to_review?.length;
  return (
    preview.rows.length > 0 &&
    preview.errors.length === 0 &&
    !preview.duplicate &&
    (!review || reviewed)
  );
}
