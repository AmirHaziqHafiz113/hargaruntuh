/**
 * Automatic stale-run recovery for a DEDICATED scheduled source (shopee-my, config.ts
 * DEDICATED_INVOCATION_SOURCE_SLUGS).
 *
 * Without this, a scheduled import that died while its import_runs row was still `running` would make
 * every later scheduled occurrence report "busy" until an admin clicked Recover Stuck Run. This pass
 * runs just BEFORE the scheduler claims the due occurrence and reuses the admin path unchanged:
 * the same 30-minute isStaleImportRun() rule and the same recoverStuckRun() transition (a non-web-crawl
 * run becomes `cancelled`, completed_at set, guarded on status + heartbeat so a worker that is still
 * alive safely wins), plus the same `source_recovered` operational event — with
 * metadata.trigger = "scheduler" so the audit trail shows who recovered it.
 *
 * It never starts anything and never moves next_run_at: recovery only clears the obstruction. The day's
 * run still depends on the ordinary claim, so a repaired row cannot cause a replacement Apify run or a
 * retry loop. A run that is NOT stale is left alone and the source still reports busy.
 *
 * Cost: one select per dedicated tick (plus one update and one event insert only when a stale run is
 * actually found) — all counted by the same request meter as everything else.
 */

import "server-only";

import type { ImportRunStatus } from "@/ingestion/types";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { recoverStuckRun } from "@/operations/imports/recovery";
import { isStaleImportRun } from "@/operations/imports/stale";

/** More than one in-flight row cannot exist (migration 0007); the cap is only a safety bound. */
const MAX_RUNNING_ROWS_INSPECTED = 3;

interface RunningRow {
  id: string;
  status: ImportRunStatus;
  started_at: string;
  heartbeat_at: string | null;
  cancellation_requested_at: string | null;
}

export interface RecoverStaleDedicatedRunSummary {
  inspected: number;
  recovered: number;
  /** In-flight rows that are not stale — the source will (correctly) report busy. */
  stillRunning: number;
  /**
   * True only when this pass READ the source's queued/running rows successfully and none remain in flight (there
   * were none, or every one was just recovered). It is the same fact runRegisteredSource's own in-flight pre-check
   * would query a moment later, so the scheduler passes it on and saves that request. The unique index from
   * migration 0007 stays the authoritative overlap guard either way.
   */
  idle: boolean;
}

export async function recoverStaleDedicatedRuns(
  source: { id: string; source_type: string },
  now: Date = new Date()
): Promise<RecoverStaleDedicatedRunSummary> {
  const summary: RecoverStaleDedicatedRunSummary = { inspected: 0, recovered: 0, stillRunning: 0, idle: false };

  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .select("id, status, started_at, heartbeat_at, cancellation_requested_at")
      .eq("data_source_id", source.id)
      .in("status", ["queued", "running"])
      .order("started_at", { ascending: true })
      .limit(MAX_RUNNING_ROWS_INSPECTED);

    if (error) {
      console.error("[scheduler] dedicated stale-run lookup failed:", error.message);

      return summary;
    }

    for (const row of (data ?? []) as unknown as RunningRow[]) {
      summary.inspected += 1;

      const snapshot = {
        status: row.status,
        startedAt: row.started_at,
        heartbeatAt: row.heartbeat_at,
        cancellationRequestedAt: row.cancellation_requested_at,
        dataSourceId: source.id,
        sourceType: source.source_type,
      };

      if (!isStaleImportRun(snapshot, now)) {
        summary.stillRunning += 1;

        continue;
      }

      const outcome = await recoverStuckRun(row.id, snapshot, { recoveredBy: "scheduler" });

      if (outcome === "recovered" || outcome === "resumed") {
        summary.recovered += 1;
        console.log(`[scheduler] stale import run recovered automatically source=${source.id} run=${row.id}`);
      } else {
        summary.stillRunning += 1; // recovery lost a race or failed: something may still be in flight
      }
    }

    summary.idle = summary.stillRunning === 0;
  } catch (error) {
    console.error("[scheduler] dedicated stale-run recovery threw:", error instanceof Error ? error.message : "unknown error");
  }

  return summary;
}
