/**
 * Stuck-run recovery — deliberately separate from cancellation.ts.
 * Cancellation asks a live worker to stop cooperatively; recovery instead
 * declares a run officially over WITHOUT any worker involvement, for the
 * case where the worker is presumed dead.
 *
 * Two outcomes, chosen by whether the stale row is a resumable chunked
 * website collection (production incident fix — see
 * src/ingestion/adapters/web-crawl/configuration.ts's own doc on
 * MAX_WEBSITE_PAGES_PER_CHUNK for the full mechanism):
 *
 *   - a stale `running` web-crawl import returns to `queued`, metadata
 *     UNTOUCHED — the next scheduler tick's existing
 *     claimQueuedImportRun() resumes it from wherever it left off (or from
 *     cursor 0 if it crashed before its first chunk ever wrote progress),
 *     never from page 1 of an already-partly-done collection.
 *   - every other stale run (Shopee, fixture, or a web-crawl run that was
 *     merely `queued`, never claimed) keeps the ORIGINAL behavior: straight
 *     to `cancelled`, which naturally releases migration 0007's partial
 *     unique index slot for that source.
 */

import "server-only";

import type { ImportRunStatus } from "@/ingestion/types";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { recordOperationalEvent } from "@/operations/monitoring/record-event";

import { isStaleImportRun, STALE_THRESHOLD_MINUTES, type StaleCheckInput } from "./stale";

/** Minutes since the run's last sign of life (heartbeat, else start) — for the audit record only. */
function ageMinutes(run: StaleCheckInput, now: Date): number | null {
  const referenceMs = Date.parse(run.status === "running" && run.heartbeatAt !== null ? run.heartbeatAt : run.startedAt);

  return Number.isFinite(referenceMs) ? Math.round((now.getTime() - referenceMs) / 60_000) : null;
}

export interface RunControlSnapshot extends StaleCheckInput {
  cancellationRequestedAt: string | null;
  /** Needed only to attribute a source_recovered operational event — see recoverStuckRun. */
  dataSourceId: string;
  /** `data_sources.source_type` for this run's source — used only to decide the resumable-vs-cancel branch below. */
  sourceType: string;
}

export type LoadRunControlSnapshotResult =
  | { status: "ok"; run: RunControlSnapshot }
  | { status: "not_found" }
  | { status: "error" };

/** Always a fresh read — never trusts whatever staleness the page happened to render. */
export async function loadRunControlSnapshot(runId: string): Promise<LoadRunControlSnapshotResult> {
  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .select(
        "status, started_at, heartbeat_at, cancellation_requested_at, data_source_id, data_source:data_sources!inner ( source_type )"
      )
      .eq("id", runId)
      .maybeSingle();

    if (error) {
      console.error("[recovery] run lookup failed:", error.message);

      return { status: "error" };
    }

    if (!data) {
      return { status: "not_found" };
    }

    const row = data as unknown as {
      status: ImportRunStatus;
      started_at: string;
      heartbeat_at: string | null;
      cancellation_requested_at: string | null;
      data_source_id: string;
      data_source: { source_type: string } | null;
    };

    return {
      status: "ok",
      run: {
        status: row.status,
        startedAt: row.started_at,
        heartbeatAt: row.heartbeat_at,
        cancellationRequestedAt: row.cancellation_requested_at,
        dataSourceId: row.data_source_id,
        sourceType: row.data_source?.source_type ?? "",
      },
    };
  } catch (error) {
    console.error("[recovery] run lookup threw:", error);

    return { status: "error" };
  }
}

export type RecoverStuckRunOutcome = "recovered" | "resumed" | "no_longer_stale" | "error";

const WEB_CRAWL_SOURCE_TYPE_LITERAL = "web-crawl";

/**
 * Moves a genuinely stale queued/running row to `cancelled` — or, for a
 * resumable chunked website collection, back to `queued` with its progress
 * preserved (see this module's own doc). `fresh` MUST come from a read
 * taken immediately before this call (loadRunControlSnapshot), never from
 * page-render state — this re-checks staleness against it again
 * regardless, as a defensive belt-and-braces measure.
 *
 * The update is guarded by an optimistic-concurrency conditional on BOTH
 * `status` and `heartbeat_at` matching exactly what was just read: if the
 * worker writes a fresh heartbeat in the gap between that read and this
 * write, zero rows match and this safely reports "no_longer_stale" instead
 * of silently claiming success. This narrows the race window to the single
 * gap between one read and the very next write in the same request — the
 * same level of rigor this codebase's other conditional admin writes use
 * (see src/lib/admin/deals/actions.ts's applyModeration), not a
 * database-level SELECT ... FOR UPDATE lock. That tiny residual window is
 * accepted, documented risk, not a gap this task closes further.
 */
export interface RecoverStuckRunOptions {
  /** Who triggered the recovery; defaults to an admin (the Recover Stuck Run button). The status transition is identical either way. */
  recoveredBy?: "admin" | "scheduler";
}

export async function recoverStuckRun(runId: string, fresh: RunControlSnapshot, options: RecoverStuckRunOptions = {}): Promise<RecoverStuckRunOutcome> {
  if (!isStaleImportRun(fresh)) {
    return "no_longer_stale";
  }

  const nowIso = new Date().toISOString();
  const recoveredBy = options.recoveredBy ?? "admin";
  // Any web-crawl source's `running` row is a chunked collection by
  // construction (dynamic-registry.ts always reports `chunked: true` for
  // web-crawl) — resumable even when it crashed during its FIRST chunk,
  // before any progress metadata was ever written. run-source.ts's own
  // `loadImportRunProgress` already treats missing/unparseable metadata as
  // cursor 0, so there is no need to require existing progress here before
  // recovering to `queued`.
  const isResumableWebCrawlRun = fresh.status === "running" && fresh.sourceType === WEB_CRAWL_SOURCE_TYPE_LITERAL;

  const update = isResumableWebCrawlRun
    ? {
        status: "queued" satisfies ImportRunStatus,
        completed_at: null,
        // metadata is deliberately OMITTED — left exactly as read, never rewritten here.
      }
    : {
        status: "cancelled" satisfies ImportRunStatus,
        completed_at: nowIso,
        // Records how/when this was cancelled even when no Request Cancel
        // preceded it — an honest audit trail, not a second status system.
        cancellation_requested_at: fresh.cancellationRequestedAt ?? nowIso,
      };

  try {
    let query = supabaseAdmin.from("import_runs").update(update).eq("id", runId).eq("status", fresh.status);

    query = fresh.heartbeatAt === null ? query.is("heartbeat_at", null) : query.eq("heartbeat_at", fresh.heartbeatAt);

    const { data, error } = await query.select("id");

    if (error) {
      console.error("[recovery] recovery update failed:", error.message);

      return "error";
    }

    if ((data ?? []).length === 0) {
      return "no_longer_stale";
    }

    // "always" strategy (dedup-policy.ts) — each recovery is a genuinely
    // separate, meaningful action worth its own record.
    await recordOperationalEvent({
      eventType: "source_recovered",
      sourceId: fresh.dataSourceId,
      importRunId: runId,
      summary: isResumableWebCrawlRun
        ? "Stuck website import recovered by an admin — resumes from its saved progress on the next scheduler tick."
        : recoveredBy === "scheduler"
          ? "Stale import run automatically recovered by the scheduler before its next scheduled run."
          : "Stuck import run recovered by an admin.",
      ...(recoveredBy === "scheduler"
        ? {
            metadata: {
              trigger: "scheduler",
              recoveredRunId: runId,
              staleThresholdMinutes: STALE_THRESHOLD_MINUTES,
              ageMinutes: ageMinutes(fresh, new Date(nowIso)),
            },
          }
        : {}),
    });

    return isResumableWebCrawlRun ? "resumed" : "recovered";
  } catch (error) {
    console.error("[recovery] recovery update threw:", error);

    return "error";
  }
}
