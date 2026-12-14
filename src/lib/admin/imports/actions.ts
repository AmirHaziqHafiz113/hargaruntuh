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

import { runWithFreePlanEnvelope, type InvocationRequestMeter } from "@/lib/observability/request-meter";

import { describeRunStatus } from "@/lib/admin/imports/status-display";
import type { ImportControlActionState, ImportOperationActionState } from "@/lib/admin/imports/types";
import { isValidUuid } from "@/lib/admin/imports/validation";
import { requireAdmin } from "@/lib/auth/admin";
import { requestRunCancellation } from "@/operations/imports/cancellation";
import { loadRunControlSnapshot, recoverStuckRun } from "@/operations/imports/recovery";
import { isAuthorizedToRecoverStuckRun } from "@/operations/imports/recovery-policy";
import { isRetryableStatus } from "@/operations/imports/retry-policy";
import { loadImportRunForRetry } from "@/operations/imports/retry";
import { runRegisteredSource } from "@/operations/imports/run-source";
import type { RunSourceRejectionReason, RunSourceResult } from "@/operations/imports/types";

const NOT_FOUND: ImportOperationActionState = { status: "error", message: "Source not found." };
const RUN_NOT_FOUND: ImportOperationActionState = {
  status: "error",
  message: "Import run not found.",
};
const NOT_RETRYABLE: ImportOperationActionState = {
  status: "error",
  message: "This run can no longer be retried.",
};
const LOOKUP_FAILED: ImportOperationActionState = {
  status: "error",
  message: "Operation failed. Please try again.",
};

const REJECTION_MESSAGES: Record<RunSourceRejectionReason, string> = {
  source_not_found: "Source not found.",
  source_inactive: "This source is not active.",
  source_not_registered: "This source is not registered to run.",
  source_environment_blocked: "This source is development-only and cannot run here.",
  source_not_configured: "This source's configuration is incomplete.",
  source_busy: "This source is currently being processed.",
  internal_error: "Operation failed. Please try again.",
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
    result.dealEvaluation.status === "failed" ? "Import completed, but deal evaluation failed." : null;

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
 * revalidatePath() inside a server action makes the framework RE-RENDER the
 * current admin page inside the SAME Worker invocation (vinext
 * app-server-action-execution.js) — on /admin/sources that is ~18 more external
 * Supabase requests. A run that opted in to the Workers Free envelope (the
 * Apify Shopee source arms the request meter) cannot afford that, so it skips the
 * in-action revalidation; the client refreshes the page in a separate request
 * (RunSourceButton → router.refresh()) and public pages revalidate on their normal
 * ISR window. Every other source revalidates exactly as before.
 */
function revalidateUnlessMetered(result: RunSourceResult, meter: InvocationRequestMeter): void {
  if (meter.armed) {
    return;
  }

  revalidateAfterOperation(result);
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
  return runWithFreePlanEnvelope(async (meter) => {
    await requireAdmin();

    if (!isValidUuid(sourceId)) {
      return NOT_FOUND;
    }

    const result = await runRegisteredSource(sourceId);

    revalidateUnlessMetered(result, meter);

    return toActionState(result);
  });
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
  return runWithFreePlanEnvelope(async (meter) => {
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

    revalidateUnlessMetered(result, meter);

    return toActionState(result);
  });
}

// -----------------------------------------------------------------------------
// Cooperative cancellation / stuck-run recovery
// -----------------------------------------------------------------------------

const CONTROL_RUN_NOT_FOUND: ImportControlActionState = { status: "error", message: "This run was not found." };
const CONTROL_ALREADY_TERMINAL: ImportControlActionState = { status: "error", message: "This run has already finished." };
const CONTROL_ALREADY_REQUESTED: ImportControlActionState = { status: "ok", message: "Cancellation was already requested." };
const CONTROL_CANCELLATION_REQUESTED: ImportControlActionState = {
  status: "ok",
  message: "Cancellation request recorded.",
};
const CONTROL_LOOKUP_FAILED: ImportControlActionState = { status: "error", message: "Changes could not be saved." };
const CONTROL_NO_LONGER_STALE: ImportControlActionState = {
  status: "error",
  message: "This run is no longer considered stuck.",
};
const CONTROL_SUPER_ADMIN_REQUIRED: ImportControlActionState = {
  status: "error",
  message: "Only a super admin can recover a stuck run.",
};
const CONTROL_RECOVERED: ImportControlActionState = {
  status: "ok",
  message: "Run recovered and marked as cancelled.",
};
/** A resumable chunked website collection — its progress is preserved and the next scheduler tick continues it, never marked cancelled. See recoverStuckRun's own doc. */
const CONTROL_RESUMED: ImportControlActionState = {
  status: "ok",
  message: "Run recovered — it will resume from its saved progress on the next scheduler tick.",
};

/** Every completed control operation touches these same admin surfaces — see the module-level revalidation doc on revalidateAfterOperation for why public paths are NOT included here (recovery/cancellation never changes product/deal data itself). */
function revalidateControlSurfaces(runId: string): void {
  revalidatePath("/admin");
  revalidatePath("/admin/imports");
  revalidatePath(`/admin/imports/${runId}`);
  revalidatePath("/admin/sources");
}

/**
 * Requests cancellation ONLY — never an immediate state change. Allowed for
 * both `admin` and `super_admin` (this is the normal, low-risk control).
 * The actual stop happens cooperatively inside the worker
 * (src/ingestion/ingest.ts) the next time it checks in.
 */
export async function requestImportCancellationAction(
  runId: string,
  _prevState: ImportControlActionState,
  _formData: FormData
): Promise<ImportControlActionState> {
  await requireAdmin();

  if (!isValidUuid(runId)) {
    return CONTROL_RUN_NOT_FOUND;
  }

  const outcome = await requestRunCancellation(runId);

  if (outcome === "requested") {
    revalidateControlSurfaces(runId);

    return CONTROL_CANCELLATION_REQUESTED;
  }

  switch (outcome) {
    case "already_requested":
      return CONTROL_ALREADY_REQUESTED;
    case "not_in_flight":
      return CONTROL_ALREADY_TERMINAL;
    case "not_found":
      return CONTROL_RUN_NOT_FOUND;
    case "error":
    default:
      return CONTROL_LOOKUP_FAILED;
  }
}

/**
 * Overrides worker ownership entirely — moves a genuinely stale run
 * straight to `cancelled` without any cooperation from a (presumed dead)
 * worker. Restricted to `super_admin`, checked from the role
 * requireAdmin() itself returns (never a browser-supplied value), because
 * this is the one control that can be wrong if the worker is not actually
 * dead. Staleness is re-verified fresh, server-side, immediately before the
 * conditional write — see recoverStuckRun's own doc for the exact guard.
 */
export async function recoverStuckImportAction(
  runId: string,
  _prevState: ImportControlActionState,
  _formData: FormData
): Promise<ImportControlActionState> {
  const admin = await requireAdmin();

  if (!isAuthorizedToRecoverStuckRun(admin.role)) {
    return CONTROL_SUPER_ADMIN_REQUIRED;
  }

  if (!isValidUuid(runId)) {
    return CONTROL_RUN_NOT_FOUND;
  }

  const snapshot = await loadRunControlSnapshot(runId);

  if (snapshot.status === "not_found") {
    return CONTROL_RUN_NOT_FOUND;
  }

  if (snapshot.status === "error") {
    return CONTROL_LOOKUP_FAILED;
  }

  const outcome = await recoverStuckRun(runId, snapshot.run);

  if (outcome === "recovered") {
    revalidateControlSurfaces(runId);

    return CONTROL_RECOVERED;
  }

  if (outcome === "resumed") {
    revalidateControlSurfaces(runId);

    return CONTROL_RESUMED;
  }

  if (outcome === "no_longer_stale") {
    return CONTROL_NO_LONGER_STALE;
  }

  return CONTROL_LOOKUP_FAILED;
}
