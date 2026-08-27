/**
 * Pure next-occurrence calculation for interval scheduling. No database, no
 * clock beyond the `now` parameter.
 *
 * Anchored on the PREVIOUS `next_run_at`, never on the actual wall-clock
 * moment the scheduler happened to claim it — this is what avoids schedule
 * drift. A source scheduled for 10:00 with a 60-minute interval whose
 * scheduler tick actually claims it at 10:07 advances to 11:00, not 11:07;
 * repeating that every cycle would otherwise creep the schedule later and
 * later.
 *
 * When a source has fallen behind by more than one interval, this jumps
 * straight to the next occurrence strictly after `now` rather than
 * advancing one interval at a time — see calculateNextRunAt's own doc for
 * why a loop is deliberately avoided.
 */

import { MIN_SCHEDULE_INTERVAL_MINUTES } from "./config";

export type NextRunCalculationFailureReason = "invalid_interval" | "invalid_previous_time";

export type NextRunCalculationResult =
  | { ok: true; nextRunAt: string }
  | { ok: false; reason: NextRunCalculationFailureReason };

/**
 * `previousNextRunAtIso` is the `next_run_at` value that just became due —
 * i.e. the row's value BEFORE this claim, not the current wall-clock time.
 *
 * Guarantees the returned instant is strictly after `now`: computes how many
 * whole intervals have elapsed since `previousNextRunAtIso` in one division
 * (no per-interval loop, so a source overdue by months is handled in O(1),
 * not with dozens of catch-up steps) and lands on the next grid point after
 * that — one scheduler invocation always advances by exactly one occurrence,
 * never several.
 */
export function calculateNextRunAt(
  previousNextRunAtIso: string,
  intervalMinutes: number,
  now: Date = new Date()
): NextRunCalculationResult {
  if (!Number.isInteger(intervalMinutes) || intervalMinutes < MIN_SCHEDULE_INTERVAL_MINUTES) {
    return { ok: false, reason: "invalid_interval" };
  }

  const previousMs = Date.parse(previousNextRunAtIso);

  if (!Number.isFinite(previousMs)) {
    return { ok: false, reason: "invalid_previous_time" };
  }

  const intervalMs = intervalMinutes * 60_000;
  const nowMs = now.getTime();

  // Not actually overdue relative to `now` (defensive — callers only invoke
  // this after isSourceDueToRun already confirmed previousMs <= nowMs).
  // Still anchored on the grid: exactly one interval past the previous slot.
  if (previousMs > nowMs) {
    return { ok: true, nextRunAt: new Date(previousMs + intervalMs).toISOString() };
  }

  const elapsedMs = nowMs - previousMs;
  const intervalsElapsed = Math.floor(elapsedMs / intervalMs) + 1;
  const nextMs = previousMs + intervalsElapsed * intervalMs;

  return { ok: true, nextRunAt: new Date(nextMs).toISOString() };
}
