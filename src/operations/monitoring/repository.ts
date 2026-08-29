/**
 * Server-only Supabase access for the monitoring foundation. Not unit
 * tested — matches this codebase's established "pure policy, tested;
 * DB-querying wrapper, not unit-tested" split (see recovery.ts, stale.ts).
 * Every function here follows the same never-throw contract every other
 * repository in this codebase uses: catch, log via console.error (message
 * only, never the raw error object, and never a query's bound values),
 * return a typed failure result.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import type { DedupStrategy } from "./dedup-policy";
import type { SchedulerHealthState } from "./scheduler-health";
import { SEVERITY_RANK, type OperationalEventSeverity, type OperationalEventType, type SafeMetadata } from "./types";

export interface InsertOperationalEventInput {
  eventType: OperationalEventType;
  severity: OperationalEventSeverity;
  sourceId: string | null;
  importRunId: string | null;
  summary: string;
  metadata: SafeMetadata;
}

/** Returns whether the insert succeeded — never throws, never surfaces the underlying error to the caller. */
export async function insertOperationalEvent(input: InsertOperationalEventInput): Promise<boolean> {
  try {
    const { error } = await supabaseAdmin.from("operational_events").insert({
      event_type: input.eventType,
      severity: input.severity,
      severity_rank: SEVERITY_RANK[input.severity],
      source_id: input.sourceId,
      import_run_id: input.importRunId,
      summary: input.summary,
      metadata: input.metadata,
    });

    if (error) {
      console.error("[monitoring] insertOperationalEvent failed:", error.message);

      return false;
    }

    return true;
  } catch (error) {
    console.error("[monitoring] insertOperationalEvent threw:", error);

    return false;
  }
}

/**
 * Whether a prior event already covers this occurrence, per `strategy`.
 * Only ever called for "once_per_run"/"cooldown" — record-event.ts skips
 * the lookup entirely for "always". A lookup that itself fails (DB error)
 * conservatively reports `false` (no match found) — a monitoring-storage
 * hiccup should never SUPPRESS a real event, only, at worst, allow one
 * extra duplicate through.
 */
export async function hasMatchingRecentEvent(
  eventType: OperationalEventType,
  strategy: DedupStrategy,
  scope: { sourceId: string | null; importRunId: string | null },
  now: Date = new Date()
): Promise<boolean> {
  if (strategy.kind === "always") {
    return false;
  }

  try {
    if (strategy.kind === "once_per_run") {
      if (!scope.importRunId) {
        // Nothing to dedup against — record rather than silently drop.
        return false;
      }

      const { data, error } = await supabaseAdmin
        .from("operational_events")
        .select("id")
        .eq("event_type", eventType)
        .eq("import_run_id", scope.importRunId)
        .limit(1);

      if (error) {
        console.error("[monitoring] once_per_run dedup lookup failed:", error.message);

        return false;
      }

      return (data ?? []).length > 0;
    }

    // "cooldown"
    if (strategy.scope === "source" && !scope.sourceId) {
      return false;
    }

    const cutoffIso = new Date(now.getTime() - strategy.cooldownMs).toISOString();

    let query = supabaseAdmin
      .from("operational_events")
      .select("id")
      .eq("event_type", eventType)
      .gte("occurred_at", cutoffIso)
      .limit(1);

    if (strategy.scope === "source") {
      query = query.eq("source_id", scope.sourceId as string);
    }

    const { data, error } = await query;

    if (error) {
      console.error("[monitoring] cooldown dedup lookup failed:", error.message);

      return false;
    }

    return (data ?? []).length > 0;
  } catch (error) {
    console.error("[monitoring] dedup lookup threw:", error);

    return false;
  }
}

function rowToSchedulerHealthState(row: {
  last_tick_at: string | null;
  last_success_at: string | null;
  last_failure_at: string | null;
  last_failure_summary: string | null;
  sources_checked: number | null;
  sources_due: number | null;
  sources_claimed: number | null;
  sources_started: number | null;
  sources_succeeded: number | null;
  sources_failed: number | null;
  sources_cancelled: number | null;
  sources_busy: number | null;
  sources_not_runnable: number | null;
  errors_count: number | null;
}): SchedulerHealthState | null {
  if (row.last_tick_at === null) {
    // Seeded row, never yet updated by a real tick.
    return null;
  }

  return {
    lastTickAt: row.last_tick_at,
    lastSuccessAt: row.last_success_at,
    lastFailureAt: row.last_failure_at,
    lastFailureSummary: row.last_failure_summary,
    sourcesChecked: row.sources_checked ?? 0,
    sourcesDue: row.sources_due ?? 0,
    sourcesClaimed: row.sources_claimed ?? 0,
    sourcesStarted: row.sources_started ?? 0,
    sourcesSucceeded: row.sources_succeeded ?? 0,
    sourcesFailed: row.sources_failed ?? 0,
    sourcesCancelled: row.sources_cancelled ?? 0,
    sourcesBusy: row.sources_busy ?? 0,
    sourcesNotRunnable: row.sources_not_runnable ?? 0,
    errorsCount: row.errors_count ?? 0,
  };
}

/** Null on lookup failure OR on a never-yet-updated seed row — both read as "unknown" by deriveSchedulerStatus(). */
export async function loadSchedulerHealthState(): Promise<SchedulerHealthState | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("scheduler_health_state")
      .select(
        "last_tick_at, last_success_at, last_failure_at, last_failure_summary, sources_checked, sources_due, sources_claimed, sources_started, sources_succeeded, sources_failed, sources_cancelled, sources_busy, sources_not_runnable, errors_count"
      )
      .eq("id", 1)
      .maybeSingle();

    if (error || !data) {
      if (error) {
        console.error("[monitoring] loadSchedulerHealthState failed:", error.message);
      }

      return null;
    }

    return rowToSchedulerHealthState(data);
  } catch (error) {
    console.error("[monitoring] loadSchedulerHealthState threw:", error);

    return null;
  }
}

/** Overwrites the singleton row (id=1, seeded by migration 0015) — never inserts a second row. */
export async function upsertSchedulerHealthState(state: SchedulerHealthState): Promise<void> {
  try {
    const { error } = await supabaseAdmin
      .from("scheduler_health_state")
      .update({
        last_tick_at: state.lastTickAt,
        last_success_at: state.lastSuccessAt,
        last_failure_at: state.lastFailureAt,
        last_failure_summary: state.lastFailureSummary,
        sources_checked: state.sourcesChecked,
        sources_due: state.sourcesDue,
        sources_claimed: state.sourcesClaimed,
        sources_started: state.sourcesStarted,
        sources_succeeded: state.sourcesSucceeded,
        sources_failed: state.sourcesFailed,
        sources_cancelled: state.sourcesCancelled,
        sources_busy: state.sourcesBusy,
        sources_not_runnable: state.sourcesNotRunnable,
        errors_count: state.errorsCount,
        updated_at: new Date().toISOString(),
      })
      .eq("id", 1);

    if (error) {
      console.error("[monitoring] upsertSchedulerHealthState failed:", error.message);
    }
  } catch (error) {
    console.error("[monitoring] upsertSchedulerHealthState threw:", error);
  }
}

export interface RunLivenessRow {
  id: string;
  status: string;
  startedAt: string;
  heartbeatAt: string | null;
  dataSourceId: string;
}

/**
 * One batched lookup for every run id in `runIds` — used by the scheduler
 * tick's stuck-run check (a "busy" outcome's importRunId, see
 * scheduler-tick-recorder.ts) instead of one query per source, keeping the
 * boundary N+1-safe even as the scheduler processes many sources per tick.
 */
export async function loadRunLivenessRows(runIds: string[]): Promise<RunLivenessRow[]> {
  if (runIds.length === 0) {
    return [];
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .select("id, status, started_at, heartbeat_at, data_source_id")
      .in("id", runIds);

    if (error) {
      console.error("[monitoring] loadRunLivenessRows failed:", error.message);

      return [];
    }

    return (data ?? []).map((row) => ({
      id: row.id as string,
      status: row.status as string,
      startedAt: row.started_at as string,
      heartbeatAt: row.heartbeat_at as string | null,
      dataSourceId: row.data_source_id as string,
    }));
  } catch (error) {
    console.error("[monitoring] loadRunLivenessRows threw:", error);

    return [];
  }
}
