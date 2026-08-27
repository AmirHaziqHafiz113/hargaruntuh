/**
 * Schedule claiming — the coordination mechanism preventing two concurrent
 * scheduler invocations from both running the same due occurrence of a
 * source.
 *
 * Pattern: before running a source, atomically move its `next_run_at`
 * forward with a conditional update guarded on the source's id PLUS every
 * field the due-check relied on: `is_active = true`, `schedule_enabled =
 * true`, the EXACT `next_run_at` value just read as due, and the EXACT
 * `schedule_interval_minutes` value used to compute the new `next_run_at`.
 * If any of those changed since the read — another scheduler invocation
 * already won this exact occurrence, an admin disabled scheduling or
 * deactivated the source, or the interval was edited — this update matches
 * zero rows and safely reports "lost" instead of overwriting a schedule
 * that has since changed out from under it. Database state is the
 * coordinator — no Redis, no advisory lock, no second ingestion path. See
 * matchesClaimGuard in claim-policy.ts for a pure, testable mirror of
 * exactly this guard.
 *
 * This is deliberately separate from migration 0007's overlap guard: 0007
 * protects actually EXECUTING a source (at most one queued/running
 * import_runs row); this protects an earlier decision (which scheduler
 * invocation gets to attempt this occurrence at all). Both can matter for
 * the exact same race — this claim is expected to make 0007's guard rarely
 * even get exercised by two schedulers, but 0007 remains authoritative
 * regardless.
 *
 * DB access (claimSourceSchedule) is kept separate from the pure result
 * interpretation (interpretClaimRows, in claim-policy.ts) purely for
 * testability — same split this codebase already uses for
 * src/operations/imports/recovery.ts vs. src/operations/imports/recovery-policy.ts.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { interpretClaimRows } from "./claim-policy";

export type ClaimSourceScheduleOutcome = "claimed" | "lost" | "error";

export interface ClaimSourceScheduleInput {
  sourceId: string;
  /** The `next_run_at` value read as due — part of the optimistic-concurrency guard. */
  expectedNextRunAt: string;
  /**
   * The `schedule_interval_minutes` value the due-read snapshot used to
   * compute `newNextRunAt` — also part of the guard, so a concurrent
   * interval edit loses this claim rather than committing a next-run value
   * computed from a now-stale interval.
   */
  expectedScheduleIntervalMinutes: number;
  /** Computed via calculateNextRunAt (src/operations/scheduler/next-run.ts) BEFORE calling this, from expectedNextRunAt + expectedScheduleIntervalMinutes. */
  newNextRunAt: string;
  /** The scheduler's own claim time — written to `last_scheduled_at` verbatim. */
  claimedAtIso: string;
}

export async function claimSourceSchedule(input: ClaimSourceScheduleInput): Promise<ClaimSourceScheduleOutcome> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .update({
        next_run_at: input.newNextRunAt,
        last_scheduled_at: input.claimedAtIso,
      })
      .eq("id", input.sourceId)
      .eq("is_active", true)
      .eq("schedule_enabled", true)
      .eq("next_run_at", input.expectedNextRunAt)
      .eq("schedule_interval_minutes", input.expectedScheduleIntervalMinutes)
      .select("id");

    if (error) {
      console.error("[scheduler] claim update failed:", error.message);

      return "error";
    }

    return interpretClaimRows(data);
  } catch (error) {
    console.error("[scheduler] claim update threw:", error);

    return "error";
  }
}
