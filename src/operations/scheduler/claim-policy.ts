/**
 * Pure result interpretation for schedule claiming. Kept in its own file,
 * separate from claim.ts (which imports the Supabase client at module
 * scope), purely so this one decision is unit-testable without a live
 * client — same split this codebase already uses for
 * src/operations/imports/recovery.ts vs. recovery-policy.ts.
 */

/**
 * Zero matching rows means the row no longer satisfies the full claim guard
 * claimSourceSchedule applies (see matchesClaimGuard below for exactly what
 * that guard checks) — another scheduler invocation already claimed this
 * exact occurrence, an admin disabled/deactivated the source, or its
 * interval changed, all between the due-read and this write. Every one of
 * those is "lost", never treated as an error.
 */
export function interpretClaimRows(rows: unknown[] | null): "claimed" | "lost" {
  return (rows ?? []).length > 0 ? "claimed" : "lost";
}

/** The row state a claim's conditional update guards against having changed since the due-read. */
export interface DataSourceScheduleSnapshot {
  isActive: boolean;
  scheduleEnabled: boolean;
  nextRunAt: string | null;
  scheduleIntervalMinutes: number | null;
}

/** The values a specific claim attempt expects to still be true — read at due-check time. */
export interface ExpectedClaimSnapshot {
  nextRunAt: string;
  scheduleIntervalMinutes: number;
}

/**
 * Pure mirror of the conditional-update guard claimSourceSchedule (claim.ts)
 * applies as real `.eq(...)` conditions in Postgres: `is_active = true`,
 * `schedule_enabled = true`, `next_run_at = expected`, and
 * `schedule_interval_minutes = expected` (identity is handled separately, by
 * `.eq("id", ...)`, and is not part of this predicate). Exists purely so the
 * GUARD'S SEMANTICS are unit-testable without a live database — the same
 * "hardcoded fact that must be kept in sync with the real SQL, verified by
 * its own tests" pattern already used for OVERLAP_INDEX_NAME/isOverlapConflict
 * in src/operations/imports/overlap.ts. This function is never called by
 * claimSourceSchedule itself; keep the two in sync by hand if either
 * changes.
 *
 * Any field drifting from what was read when the source was found due —
 * `is_active` or `schedule_enabled` flipping, or the interval changing —
 * must lose the claim rather than silently overwrite a schedule an admin
 * has since changed.
 */
export function matchesClaimGuard(current: DataSourceScheduleSnapshot, expected: ExpectedClaimSnapshot): boolean {
  return (
    current.isActive &&
    current.scheduleEnabled &&
    current.nextRunAt === expected.nextRunAt &&
    current.scheduleIntervalMinutes === expected.scheduleIntervalMinutes
  );
}
