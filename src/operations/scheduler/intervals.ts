/**
 * Central allowlist of admin-selectable scheduling intervals. No database,
 * no server-only marker — safe to import from both the server actions
 * (src/lib/admin/imports/schedule-actions.ts) and the client `<select>`
 * that renders these options (src/components/admin/imports/ManageSourceScheduleControls.tsx).
 *
 * This is the ONLY set of interval values the enable/change-interval server
 * actions will accept, regardless of what a `<select>` element in the
 * browser claims to have submitted — see isAllowedScheduleInterval below,
 * which the actions call independently rather than trusting the submitted
 * value just because it happens to match one of these options.
 *
 * Every value here already satisfies MIN_SCHEDULE_INTERVAL_MINUTES (config.ts)
 * and the `data_sources_schedule_interval_range` CHECK constraint added by
 * supabase/migrations/0010_source_scheduling.sql — this allowlist is a
 * stricter, curated SUBSET of what the database would technically permit,
 * chosen for a sensible admin UI rather than allowing arbitrary minute
 * counts.
 */

export interface ScheduleIntervalOption {
  minutes: number;
  label: string;
}

export const SCHEDULE_INTERVAL_OPTIONS: readonly ScheduleIntervalOption[] = [
  { minutes: 15, label: "Every 15 minutes" },
  { minutes: 30, label: "Every 30 minutes" },
  { minutes: 60, label: "Every hour" },
  { minutes: 180, label: "Every 3 hours" },
  { minutes: 360, label: "Every 6 hours" },
  { minutes: 720, label: "Every 12 hours" },
  { minutes: 1440, label: "Every day" },
];

const ALLOWED_MINUTES: ReadonlySet<number> = new Set(SCHEDULE_INTERVAL_OPTIONS.map((option) => option.minutes));

/**
 * The server's own independent check. Accepts `unknown` since it exists
 * specifically to validate a value parsed out of FormData — never assume a
 * submitted value came from the `<select>` this module renders.
 */
export function isAllowedScheduleInterval(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && ALLOWED_MINUTES.has(value);
}
