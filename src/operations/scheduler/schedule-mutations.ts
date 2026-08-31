/**
 * All database access for the /admin/sources schedule mutation actions
 * (enable / change interval / disable). Server-only: goes through
 * `supabaseAdmin`. Kept separate from the pure eligibility checks
 * (schedule-mutation-policy.ts) purely for testability — see that module's
 * own doc.
 *
 * Every mutation here is a CONDITIONAL update guarded on the exact
 * `schedule_enabled` state the caller just reloaded and validated against
 * (schedule-mutation-policy.ts) — the same "reload fresh, then guard the
 * write with a conditional update" shape already used by
 * src/operations/imports/recovery.ts and src/operations/scheduler/claim.ts.
 * Zero affected rows means the row's `schedule_enabled` state changed in
 * the gap between the reload and this write (another admin/process beat
 * this request to it) — reported as "stale", never silently treated as
 * success and never retried automatically.
 *
 * None of these three functions ever call runIngestion(), runRegisteredSource(),
 * or touch `import_runs` — enabling/changing/disabling a schedule here is
 * configuration only. The existing scheduler service
 * (src/operations/scheduler/run-due-sources.ts) is what actually notices
 * `schedule_enabled = true` and `next_run_at <= now` later, on its own; this
 * module must never duplicate that due-check logic.
 *
 * None of these three functions ever write `last_scheduled_at` — that
 * column means "the scheduler itself claimed an occurrence"
 * (src/operations/scheduler/claim.ts) and must never be confused with an
 * admin merely configuring the schedule.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { calculateNextRunAt } from "./next-run";

export interface SourceScheduleSnapshot {
  id: string;
  slug: string;
  isActive: boolean;
  scheduleEnabled: boolean;
  /** `data_sources.source_type` — added so callers (schedule-actions.ts) can apply a source-type-specific interval floor (src/operations/scheduler/website-interval-policy.ts) and pick the right scheduling-capability check (src/ingestion/dynamic-registry.ts) without a second query. */
  sourceType: string;
}

export type LoadSourceScheduleSnapshotResult =
  | { status: "ok"; source: SourceScheduleSnapshot }
  | { status: "not_found" }
  | { status: "error" };

/** Always a fresh read — never trusts whatever scheduling state the page happened to render. */
export async function loadSourceScheduleSnapshot(sourceId: string): Promise<LoadSourceScheduleSnapshotResult> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select("id, slug, is_active, schedule_enabled, source_type")
      .eq("id", sourceId)
      .maybeSingle();

    if (error) {
      console.error("[schedule-mutations] source lookup failed:", error.message);

      return { status: "error" };
    }

    if (!data) {
      return { status: "not_found" };
    }

    const row = data as { id: string; slug: string; is_active: boolean; schedule_enabled: boolean; source_type: string };

    return {
      status: "ok",
      source: {
        id: row.id,
        slug: row.slug,
        isActive: row.is_active,
        scheduleEnabled: row.schedule_enabled,
        sourceType: row.source_type,
      },
    };
  } catch (error) {
    console.error("[schedule-mutations] source lookup threw:", error);

    return { status: "error" };
  }
}

export type ApplyScheduleMutationOutcome = "applied" | "stale" | "error";

/**
 * `next_run_at` is deliberately `now + intervalMinutes`, never immediate —
 * reuses calculateNextRunAt (next-run.ts) anchored at `now` itself (rather
 * than some prior scheduled time, since there is none yet), which reduces
 * to exactly "now + one interval" for a fresh enable. Guarded on
 * `schedule_enabled = false`: a source already enabled by a concurrent
 * request loses this write and reports "stale".
 */
export async function applyEnableSchedule(
  sourceId: string,
  intervalMinutes: number,
  now: Date
): Promise<ApplyScheduleMutationOutcome> {
  const nextRun = calculateNextRunAt(now.toISOString(), intervalMinutes, now);

  if (!nextRun.ok) {
    // Unreachable in practice: the interval is already validated against
    // the fixed allowlist (src/operations/scheduler/intervals.ts) before
    // this is ever called. Defensive only.
    console.error("[schedule-mutations] enable computed an invalid next run:", nextRun.reason);

    return "error";
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .update({
        schedule_enabled: true,
        schedule_interval_minutes: intervalMinutes,
        next_run_at: nextRun.nextRunAt,
        updated_at: now.toISOString(),
      })
      .eq("id", sourceId)
      .eq("schedule_enabled", false)
      .select("id");

    if (error) {
      console.error("[schedule-mutations] enable update failed:", error.message);

      return "error";
    }

    return (data ?? []).length > 0 ? "applied" : "stale";
  } catch (error) {
    console.error("[schedule-mutations] enable update threw:", error);

    return "error";
  }
}

/**
 * Intentionally resets the cadence from `now`, exactly like
 * applyEnableSchedule — the new `next_run_at` is `now + newInterval`, NOT
 * derived from the previous `next_run_at`. An administrator explicitly
 * changing the interval means "start the new cadence from this moment", not
 * "pretend the old cadence's timing still applies." Guarded on
 * `schedule_enabled = true`: a source disabled by a concurrent request
 * loses this write and reports "stale".
 */
export async function applyUpdateScheduleInterval(
  sourceId: string,
  intervalMinutes: number,
  now: Date
): Promise<ApplyScheduleMutationOutcome> {
  const nextRun = calculateNextRunAt(now.toISOString(), intervalMinutes, now);

  if (!nextRun.ok) {
    // Unreachable in practice — see applyEnableSchedule's identical note.
    console.error("[schedule-mutations] interval update computed an invalid next run:", nextRun.reason);

    return "error";
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .update({
        schedule_interval_minutes: intervalMinutes,
        next_run_at: nextRun.nextRunAt,
        updated_at: now.toISOString(),
      })
      .eq("id", sourceId)
      .eq("schedule_enabled", true)
      .select("id");

    if (error) {
      console.error("[schedule-mutations] interval update failed:", error.message);

      return "error";
    }

    return (data ?? []).length > 0 ? "applied" : "stale";
  } catch (error) {
    console.error("[schedule-mutations] interval update threw:", error);

    return "error";
  }
}

/**
 * Clears `schedule_interval_minutes`/`next_run_at` back to NULL (mirroring
 * every other source's disabled-by-default state) but deliberately leaves
 * `last_scheduled_at` untouched — it stays as historical information about
 * when the scheduler last claimed this source, visible on /admin/sources
 * even after scheduling is turned off. Guarded on `schedule_enabled = true`:
 * an already-disabled source loses this write and reports "stale".
 */
export async function applyDisableSchedule(sourceId: string, now: Date): Promise<ApplyScheduleMutationOutcome> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .update({
        schedule_enabled: false,
        schedule_interval_minutes: null,
        next_run_at: null,
        updated_at: now.toISOString(),
      })
      .eq("id", sourceId)
      .eq("schedule_enabled", true)
      .select("id");

    if (error) {
      console.error("[schedule-mutations] disable update failed:", error.message);

      return "error";
    }

    return (data ?? []).length > 0 ? "applied" : "stale";
  } catch (error) {
    console.error("[schedule-mutations] disable update threw:", error);

    return "error";
  }
}
