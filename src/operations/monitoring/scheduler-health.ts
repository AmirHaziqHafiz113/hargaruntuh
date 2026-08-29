/**
 * Pure scheduler-health derivation. Two separate concerns:
 *
 *  1. deriveSchedulerHealthStateUpdate() — turns one tick's
 *     RunDueSourcesResult into the full row to upsert into the singleton
 *     `scheduler_health_state` table (migration 0015). This is the
 *     "compact state" half of section 4's "prefer a compact health/state
 *     design plus exceptional events" instruction — called every tick
 *     (every 5 minutes, per wrangler.jsonc), overwriting id=1 rather than
 *     inserting a new row, so this table never grows.
 *
 *  2. deriveSchedulerStatus() — turns a *previously stored* health-state
 *     row into the coarse "ok / failing / down / unknown" status shown on
 *     /admin/operations' summary card. Kept separate from (1) so the
 *     dashboard's read path can reuse it without recomputing anything
 *     tick-specific.
 *
 * No database, no network — record-scheduler-tick.ts (server-only) is what
 * actually calls runDueSources(), passes its result through this module,
 * and upserts the row.
 */

import type { RunDueSourcesResult } from "@/operations/scheduler/types";

export interface SchedulerHealthState {
  lastTickAt: string;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  /** Sanitized, human-readable — never a raw error/stack (see sanitize.ts). Null when the run had no failure to report. */
  lastFailureSummary: string | null;
  sourcesChecked: number;
  sourcesDue: number;
  sourcesClaimed: number;
  sourcesStarted: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  sourcesCancelled: number;
  sourcesBusy: number;
  sourcesNotRunnable: number;
  errorsCount: number;
}

/**
 * A tick "fails" here only when runDueSources() itself reports
 * `status: "error"` (it caught something it couldn't recover from) — this
 * is deliberately NOT triggered by a nonzero `summary.errors` (individual
 * claim_error/run_error outcomes for specific sources), which the counts
 * on this same row already surface without needing a distinct failure
 * event. Keeping "tick failed" narrow avoids the exact "insert endlessly"
 * failure mode section 10 warns about — see dedup-policy.ts's cooldown
 * strategy for scheduler_tick_failed, which governs the EVENT half of
 * this; this state row updates every tick regardless.
 */
export function deriveSchedulerHealthStateUpdate(
  result: RunDueSourcesResult,
  previous: SchedulerHealthState | null,
  now: Date = new Date()
): SchedulerHealthState {
  const nowIso = now.toISOString();

  if (result.status === "error") {
    return {
      lastTickAt: nowIso,
      lastSuccessAt: previous?.lastSuccessAt ?? null,
      lastFailureAt: nowIso,
      lastFailureSummary: "Scheduler tick failed unexpectedly — see Worker logs for detail.",
      sourcesChecked: previous?.sourcesChecked ?? 0,
      sourcesDue: previous?.sourcesDue ?? 0,
      sourcesClaimed: previous?.sourcesClaimed ?? 0,
      sourcesStarted: previous?.sourcesStarted ?? 0,
      sourcesSucceeded: previous?.sourcesSucceeded ?? 0,
      sourcesFailed: previous?.sourcesFailed ?? 0,
      sourcesCancelled: previous?.sourcesCancelled ?? 0,
      sourcesBusy: previous?.sourcesBusy ?? 0,
      sourcesNotRunnable: previous?.sourcesNotRunnable ?? 0,
      errorsCount: previous?.errorsCount ?? 0,
    };
  }

  const { summary } = result;

  return {
    lastTickAt: nowIso,
    lastSuccessAt: nowIso,
    lastFailureAt: previous?.lastFailureAt ?? null,
    lastFailureSummary: previous?.lastFailureSummary ?? null,
    sourcesChecked: summary.checked,
    sourcesDue: summary.due,
    sourcesClaimed: summary.claimed,
    sourcesStarted: summary.started,
    sourcesSucceeded: summary.succeeded,
    sourcesFailed: summary.failed,
    sourcesCancelled: summary.cancelled,
    sourcesBusy: summary.busy,
    sourcesNotRunnable: summary.notRunnable,
    errorsCount: summary.errors,
  };
}

export const SCHEDULER_STATUSES = ["ok", "failing", "down", "unknown"] as const;
export type SchedulerStatus = (typeof SCHEDULER_STATUSES)[number];

/**
 * Cloudflare Cron fires every 5 minutes (wrangler.jsonc). A gap of more
 * than 3 missed ticks (15 minutes) without any recorded tick at all points
 * at the cron/Worker itself, not at a source-level failure — surfaced as
 * "down" rather than "failing" so an admin doesn't waste time looking at
 * individual sources for what is actually an infra-level problem.
 */
const DOWN_THRESHOLD_MS = 15 * 60 * 1000;

/**
 * "failing" vs "ok" is decided purely by which of lastSuccessAt/
 * lastFailureAt is more recent — NOT by errorsCount, since a tick can
 * complete (status "ok") while individual sources still failed; that is
 * normal, ongoing operation surfaced via the per-source counts and health
 * table, not a scheduler-level problem.
 */
export function deriveSchedulerStatus(state: SchedulerHealthState | null, now: Date = new Date()): SchedulerStatus {
  if (state === null) {
    return "unknown";
  }

  const lastTickMs = Date.parse(state.lastTickAt);

  if (!Number.isFinite(lastTickMs) || now.getTime() - lastTickMs > DOWN_THRESHOLD_MS) {
    return "down";
  }

  const lastFailureMs = state.lastFailureAt ? Date.parse(state.lastFailureAt) : null;
  const lastSuccessMs = state.lastSuccessAt ? Date.parse(state.lastSuccessAt) : null;

  if (lastFailureMs !== null && (lastSuccessMs === null || lastFailureMs > lastSuccessMs)) {
    return "failing";
  }

  return "ok";
}
