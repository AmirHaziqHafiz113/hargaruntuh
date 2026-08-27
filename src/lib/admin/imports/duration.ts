/**
 * Pure, dependency-free run-duration helpers. No database, no date library —
 * `Date.parse`/`Date.now` only.
 */

import type { RunDuration } from "./types";

/**
 * `completedAt === null` means the run hasn't finished — `ms` becomes
 * "elapsed so far" (relative to `now`), and `isOngoing` is set so callers
 * never mistake it for a final duration. Negative results (clock skew,
 * corrupt data) are clamped to 0 rather than surfaced as a negative number.
 */
export function calculateRunDuration(
  startedAt: string,
  completedAt: string | null,
  now: Date = new Date()
): RunDuration {
  const startMs = Date.parse(startedAt);
  const endMs = completedAt !== null ? Date.parse(completedAt) : now.getTime();

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return { ms: 0, isOngoing: completedAt === null };
  }

  return { ms: Math.max(0, endMs - startMs), isOngoing: completedAt === null };
}

/** Human-friendly: "840 ms", "12.4 s", "2 m 13 s". Never negative — callers already clamp at the source. */
export function formatDurationMs(ms: number): string {
  const safeMs = Math.max(0, ms);

  if (safeMs < 1000) {
    return `${Math.round(safeMs)} ms`;
  }

  if (safeMs < 60_000) {
    return `${(safeMs / 1000).toFixed(1)} s`;
  }

  const totalSeconds = Math.round(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${minutes} m ${seconds} s`;
}

/**
 * Ranking value for the "longest" sort — completed-run duration only.
 * Ongoing runs (no `completedAt` yet) return `null` so they never dominate
 * a "longest" ranking with a still-growing "elapsed so far" figure; callers
 * sort `null` to the end regardless of sort direction.
 */
export function getSortableDurationMs(startedAt: string, completedAt: string | null): number | null {
  if (completedAt === null) {
    return null;
  }

  const { ms } = calculateRunDuration(startedAt, completedAt);

  return ms;
}
