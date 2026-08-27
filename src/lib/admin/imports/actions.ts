"use server";

/**
 * Admin import-orchestration actions for /admin/imports and /admin/sources.
 *
 * Each action independently calls requireAdmin() as its first step — the
 * (protected) route group's layout already gates the PAGE, but a Server
 * Action is its own entry point and must never rely solely on the page that
 * happened to render its trigger button.
 *
 * Both actions are thin: validate a single id, delegate execution entirely
 * to the reusable orchestration service (src/operations/imports/run-source.ts),
 * map its typed result to a safe display string, and revalidate the
 * affected paths. Neither accepts anything from the browser beyond that one
 * validated id — adapter names, source types, and configuration are always
 * resolved server-side by the orchestration service itself.
 */

import { revalidatePath } from "next/cache";

import { describeRunStatus } from "@/lib/admin/imports/status-display";
import type { ImportOperationActionState } from "@/lib/admin/imports/types";
import { isValidUuid } from "@/lib/admin/imports/validation";
import { requireAdmin } from "@/lib/auth/admin";
import { isRetryableStatus } from "@/operations/imports/retry-policy";
import { loadImportRunForRetry } from "@/operations/imports/retry";
import { runRegisteredSource } from "@/operations/imports/run-source";
import type { RunSourceRejectionReason, RunSourceResult } from "@/operations/imports/types";

const NOT_FOUND: ImportOperationActionState = { status: "error", message: "Sumber tidak dijumpai." };
const RUN_NOT_FOUND: ImportOperationActionState = {
  status: "error",
  message: "Larian import tidak dijumpai.",
};
const NOT_RETRYABLE: ImportOperationActionState = {
  status: "error",
  message: "Run ini tidak lagi boleh dicuba semula.",
};
const LOOKUP_FAILED: ImportOperationActionState = {
  status: "error",
  message: "Operasi gagal. Sila cuba lagi.",
};

const REJECTION_MESSAGES: Record<RunSourceRejectionReason, string> = {
  source_not_found: "Sumber tidak dijumpai.",
  source_inactive: "Sumber ini tidak aktif.",
  source_not_registered: "Sumber ini tidak didaftarkan untuk dijalankan.",
  source_environment_blocked: "Sumber ini hanya untuk pembangunan dan tidak boleh dijalankan di sini.",
  source_busy: "Sumber ini sedang diproses.",
  internal_error: "Operasi gagal. Sila cuba lagi.",
};

/** Maps the orchestration service's typed result to safe display text — never a raw Supabase/Postgres error. */
function toActionState(result: RunSourceResult): ImportOperationActionState {
  if (result.status === "error") {
    return {
      status: "error",
      message: REJECTION_MESSAGES[result.reason],
      inFlightRunId: result.inFlightRunId ?? undefined,
    };
  }

  const display = describeRunStatus(result.importStatus, result.rejected);
  const dealEvaluationWarning =
    result.dealEvaluation.status === "failed" ? "Import selesai, tetapi penilaian deal gagal." : null;

  return {
    status: "ok",
    message: `Import ${display.label.toLowerCase()}.`,
    importRunId: result.importRunId,
    dealEvaluationWarning,
  };
}

/**
 * Admin surfaces are revalidated for every completed operation, regardless
 * of outcome — even a failed/cancelled run changes what /admin/imports and
 * /admin/sources should show. Public surfaces are revalidated only when
 * ingestion actually succeeded, since only then could listing/deal data
 * have changed. Dynamic product/category/marketplace pages are revalidated
 * by PATTERN, not by a specific slug: this generic operation has no way to
 * know in advance which listings a future real adapter will touch (unlike
 * src/lib/admin/deals/actions.ts's revalidateDealSurfaces, which acts on
 * one already-known deal/listing/product). /search is already fully
 * dynamic (src/app/(public)/search/page.tsx) — nothing to invalidate there.
 */
function revalidateAfterOperation(result: RunSourceResult): void {
  revalidatePath("/admin");
  revalidatePath("/admin/imports");
  revalidatePath("/admin/sources");
  revalidatePath("/admin/products");
  revalidatePath("/admin/listings");
  revalidatePath("/admin/deals");

  if (result.status === "ok" && result.importRunId) {
    revalidatePath(`/admin/imports/${result.importRunId}`);
  }

  if (result.status !== "ok" || result.importStatus !== "succeeded") {
    return;
  }

  revalidatePath("/");
  revalidatePath("/deals");
  revalidatePath("/products");
  revalidatePath("/(public)/products/[slug]", "page");
  revalidatePath("/(public)/category/[slug]", "page");
  revalidatePath("/(public)/marketplace/[slug]", "page");
}

/**
 * Input is a single validated `sourceId` — never a source_type, adapter
 * name, configuration, or URL. The source row is reloaded server-side by
 * runRegisteredSource(), which resolves everything else itself.
 */
export async function runSourceNowAction(
  sourceId: string,
  _prevState: ImportOperationActionState,
  _formData: FormData
): Promise<ImportOperationActionState> {
  await requireAdmin();

  if (!isValidUuid(sourceId)) {
    return NOT_FOUND;
  }

  const result = await runRegisteredSource(sourceId);

  revalidateAfterOperation(result);

  return toActionState(result);
}

/**
 * Retry never mutates the historical run. It reloads the run FRESH (never
 * trusting whatever status the page happened to render it with), confirms
 * it is still `failed`/`cancelled`, resolves its `data_source_id`, and runs
 * that source again through the exact same reusable path as "Run Now" —
 * producing a genuinely new import_runs row, never touching the old one's
 * id or status.
 */
export async function retryImportRunAction(
  runId: string,
  _prevState: ImportOperationActionState,
  _formData: FormData
): Promise<ImportOperationActionState> {
  await requireAdmin();

  if (!isValidUuid(runId)) {
    return RUN_NOT_FOUND;
  }

  const existing = await loadImportRunForRetry(runId);

  if (existing.status === "not_found") {
    return RUN_NOT_FOUND;
  }

  if (existing.status === "error") {
    return LOOKUP_FAILED;
  }

  if (!isRetryableStatus(existing.run.status)) {
    return NOT_RETRYABLE;
  }

  const result = await runRegisteredSource(existing.run.dataSourceId);

  revalidateAfterOperation(result);

  return toActionState(result);
}
