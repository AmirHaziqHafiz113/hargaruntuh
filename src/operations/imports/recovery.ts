/**
 * Stuck-run recovery — deliberately separate from cancellation.ts.
 * Cancellation asks a live worker to stop cooperatively; recovery instead
 * declares a run officially over WITHOUT any worker involvement, for the
 * case where the worker is presumed dead. It moves `status` directly to
 * `cancelled`, which naturally releases migration 0007's partial unique
 * index slot for that source.
 */

import "server-only";

import type { ImportRunStatus } from "@/ingestion/types";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { recordOperationalEvent } from "@/operations/monitoring/record-event";

import { isStaleImportRun, type StaleCheckInput } from "./stale";

export interface RunControlSnapshot extends StaleCheckInput {
  cancellationRequestedAt: string | null;
  /** Needed only to attribute a source_recovered operational event — see recoverStuckRun. */
  dataSourceId: string;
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
      .select("status, started_at, heartbeat_at, cancellation_requested_at, data_source_id")
      .eq("id", runId)
      .maybeSingle();

    if (error) {
      console.error("[recovery] run lookup failed:", error.message);

      return { status: "error" };
    }

    if (!data) {
      return { status: "not_found" };
    }

    const row = data as {
      status: ImportRunStatus;
      started_at: string;
      heartbeat_at: string | null;
      cancellation_requested_at: string | null;
      data_source_id: string;
    };

    return {
      status: "ok",
      run: {
        status: row.status,
        startedAt: row.started_at,
        heartbeatAt: row.heartbeat_at,
        cancellationRequestedAt: row.cancellation_requested_at,
        dataSourceId: row.data_source_id,
      },
    };
  } catch (error) {
    console.error("[recovery] run lookup threw:", error);

    return { status: "error" };
  }
}

export type RecoverStuckRunOutcome = "recovered" | "no_longer_stale" | "error";

/**
 * Moves a genuinely stale queued/running row to `cancelled`. `fresh` MUST
 * come from a read taken immediately before this call (loadRunControlSnapshot),
 * never from page-render state — this re-checks staleness against it again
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
export async function recoverStuckRun(runId: string, fresh: RunControlSnapshot): Promise<RecoverStuckRunOutcome> {
  if (!isStaleImportRun(fresh)) {
    return "no_longer_stale";
  }

  const nowIso = new Date().toISOString();

  try {
    let query = supabaseAdmin
      .from("import_runs")
      .update({
        status: "cancelled" satisfies ImportRunStatus,
        completed_at: nowIso,
        // Records how/when this was cancelled even when no Request Cancel
        // preceded it — an honest audit trail, not a second status system.
        cancellation_requested_at: fresh.cancellationRequestedAt ?? nowIso,
      })
      .eq("id", runId)
      .eq("status", fresh.status);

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
      summary: "Stuck import run recovered by an admin.",
    });

    return "recovered";
  } catch (error) {
    console.error("[recovery] recovery update threw:", error);

    return "error";
  }
}
