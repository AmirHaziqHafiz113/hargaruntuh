/**
 * The scheduler-tick failure-capture boundary (task section 9) — the ONE
 * call site wired into
 * src/operations/scheduler/cloudflare-scheduled-handler.ts, right after
 * runDueSources() returns. Two responsibilities, both best-effort and
 * never able to affect the scheduler's own return value:
 *
 *   1. Refresh the compact `scheduler_health_state` singleton row — every
 *      tick, success or failure (section 4's "compact state" half).
 *   2. Detect stuck runs among this tick's "busy" outcomes and record ONE
 *      `source_import_stuck` event per run (section 10's "one stuck-import
 *      event per run" — enforced by dedup-policy.ts's once_per_run
 *      strategy, not by anything bespoke here).
 *
 * Deliberately does NOT walk every source on every tick looking for stuck
 * runs — only the sources THIS tick already found busy, via ONE batched
 * lookup (loadRunLivenessRows), so this boundary stays O(sources touched
 * this tick), never O(all sources) and never N+1.
 */

import "server-only";

import { isStaleImportRun } from "@/operations/imports/stale";
import type { RunDueSourcesResult } from "@/operations/scheduler/types";

import { deriveSchedulerHealthStateUpdate } from "./scheduler-health";
import { loadRunLivenessRows, loadSchedulerHealthState, upsertSchedulerHealthState } from "./repository";
import { recordOperationalEvent } from "./record-event";

async function recordStuckRunsFromTick(result: RunDueSourcesResult): Promise<void> {
  if (result.status !== "ok") {
    return;
  }

  const busyRunIds = result.summary.results
    .filter((r) => r.outcome === "busy" && r.importRunId !== null)
    .map((r) => r.importRunId as string);

  if (busyRunIds.length === 0) {
    return;
  }

  const livenessRows = await loadRunLivenessRows(busyRunIds);
  const now = new Date();

  for (const row of livenessRows) {
    if (row.status !== "queued" && row.status !== "running") {
      continue;
    }

    const stale = isStaleImportRun({ status: row.status as "queued" | "running", startedAt: row.startedAt, heartbeatAt: row.heartbeatAt }, now);

    if (!stale) {
      continue;
    }

    await recordOperationalEvent({
      eventType: "source_import_stuck",
      sourceId: row.dataSourceId,
      importRunId: row.id,
      summary: "Import run appears stuck — no recent heartbeat.",
    });
  }
}

/**
 * Called once per tick from the Cloudflare scheduled handler. Never
 * throws, never returns anything the handler needs to act on — purely a
 * side-effecting observability step layered on top of the scheduler's
 * already-complete, already-logged real result.
 */
export async function recordSchedulerTick(result: RunDueSourcesResult): Promise<void> {
  try {
    const previous = await loadSchedulerHealthState();
    const update = deriveSchedulerHealthStateUpdate(result, previous);

    await upsertSchedulerHealthState(update);

    if (result.status === "error") {
      await recordOperationalEvent({
        eventType: "scheduler_tick_failed",
        summary: "Scheduler tick failed unexpectedly.",
      });

      return;
    }

    await recordStuckRunsFromTick(result);
  } catch (error) {
    console.error("[monitoring] recordSchedulerTick threw unexpectedly:", error);
  }
}
