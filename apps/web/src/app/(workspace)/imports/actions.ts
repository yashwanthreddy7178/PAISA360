"use server";

import { financeRequest } from "../../../lib/finance-api";
import {
  type ImportKind,
  type SchedulePreview,
  type StatementPreview,
  failureMessage,
  importBody,
} from "./import-view";

export type PreviewResult =
  | { ok: true; preview: StatementPreview | SchedulePreview }
  | { ok: false; message: string };
export type ConfirmResult =
  { ok: true; imported: number } | { ok: false; message: string };

const paths: Record<ImportKind, string> = {
  statement: "statement-imports",
  schedule: "loan-schedule-imports",
};
const fingerprintPattern = /^[0-9a-f]{64}$/;
const invalid = "Choose a destination and a valid file, then preview it again.";

// Arguments arrive from the browser, so each action validates them again. The API
// authenticates the session, checks ownership and parses the file.
async function send(
  kind: ImportKind,
  step: "preview" | "confirm",
  body: object,
) {
  const response = await financeRequest(`${paths[kind]}/${step}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!response) return { status: null, data: null };
  try {
    return {
      status: response.status,
      data: (await response.json()) as unknown,
    };
  } catch {
    return { status: response.status, data: null };
  }
}

function isPreview(data: unknown): data is StatementPreview | SchedulePreview {
  if (typeof data !== "object" || data === null) return false;
  const preview = data as Record<string, unknown>;
  return (
    typeof preview.fingerprint === "string" &&
    Array.isArray(preview.rows) &&
    Array.isArray(preview.errors)
  );
}

/** Parse the file on the API without saving anything. */
export async function previewImport(input: unknown): Promise<PreviewResult> {
  const parsed = importBody(input);
  if (!parsed.ok) return { ok: false, message: invalid };
  const { status, data } = await send(parsed.kind, "preview", parsed.body);
  if (status === 200 && isPreview(data)) return { ok: true, preview: data };
  return { ok: false, message: failureMessage(status, parsed.kind) };
}

/** Save the previewed file. The API parses it again and checks the fingerprint. */
export async function confirmImport(
  input: unknown,
  fingerprint: unknown,
  reviewed: unknown,
): Promise<ConfirmResult> {
  const parsed = importBody(input);
  if (
    !parsed.ok ||
    typeof fingerprint !== "string" ||
    !fingerprintPattern.test(fingerprint)
  ) {
    return { ok: false, message: invalid };
  }
  const body = {
    ...parsed.body,
    fingerprint,
    ...(parsed.kind === "schedule" && {
      pdf_values_reviewed: reviewed === true,
    }),
  };
  const { status, data } = await send(parsed.kind, "confirm", body);
  if (status === 200 && typeof data === "number" && Number.isInteger(data)) {
    return { ok: true, imported: data };
  }
  return { ok: false, message: failureMessage(status, parsed.kind) };
}
