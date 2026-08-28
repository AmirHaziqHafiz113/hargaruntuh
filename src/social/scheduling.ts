/**
 * Pure MYT-aware scheduling logic for social posts. No database, no
 * Next.js types — every function takes `now` explicitly, same determinism
 * rule as src/lib/admin/analytics/date-range.ts.
 *
 * The admin always operates in Asia/Kuala_Lumpur (a fixed UTC+8 offset, no
 * daylight saving — safe to hard-code, per this task's own instruction).
 * Storage stays UTC/`timestamptz` throughout — this module only converts at
 * the two edges: parsing an admin's `<input type="datetime-local">` value
 * into a UTC ISO string to store, and formatting a stored UTC ISO string back
 * into that same input's MYT wall-clock value to pre-fill the form.
 *
 * MALAYSIA_UTC_OFFSET_MS is reproduced here (not imported from
 * src/lib/admin/analytics/date-range.ts) so the social engine has no
 * dependency on an unrelated admin UI module — the exact same reasoning that
 * module's own doc comment gives for reproducing it from
 * src/lib/admin/dashboard.ts rather than importing it.
 */

const HOUR_MS = 60 * 60 * 1000;
export const MALAYSIA_UTC_OFFSET_MS = 8 * HOUR_MS;

const DATETIME_LOCAL_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

export type ScheduleParseResult = { ok: true; iso: string } | { ok: false; reason: string };

/**
 * Parses an `<input type="datetime-local">` value (e.g. "2026-09-01T14:30"),
 * interpreted as Asia/Kuala_Lumpur wall-clock time, into a UTC ISO instant.
 * Fails closed for: empty/malformed input, an unparseable calendar
 * date/time, or a resulting instant that is not strictly in the future of
 * `now` — "cannot schedule in the past" is enforced right here, the one
 * place every caller (the schedule admin action) goes through.
 */
export function parseScheduleInput(localValue: string, now: Date = new Date()): ScheduleParseResult {
  const trimmed = localValue.trim();
  const match = DATETIME_LOCAL_PATTERN.exec(trimmed);

  if (!match) {
    return { ok: false, reason: "Invalid date/time format." };
  }

  const [, year, month, day, hour, minute] = match;
  const utcMs =
    Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute)) - MALAYSIA_UTC_OFFSET_MS;

  if (!Number.isFinite(utcMs)) {
    return { ok: false, reason: "Invalid date/time." };
  }

  // Date.UTC silently normalizes out-of-range fields (e.g. month 13) instead
  // of failing — round-tripping and comparing catches that rather than
  // trusting an input like "2026-13-40" to have been rejected already.
  const roundTrip = new Date(utcMs + MALAYSIA_UTC_OFFSET_MS);
  const roundTripMatches =
    roundTrip.getUTCFullYear() === Number(year) &&
    roundTrip.getUTCMonth() === Number(month) - 1 &&
    roundTrip.getUTCDate() === Number(day) &&
    roundTrip.getUTCHours() === Number(hour) &&
    roundTrip.getUTCMinutes() === Number(minute);

  if (!roundTripMatches) {
    return { ok: false, reason: "Invalid date/time." };
  }

  if (utcMs <= now.getTime()) {
    return { ok: false, reason: "Cannot schedule in the past." };
  }

  return { ok: true, iso: new Date(utcMs).toISOString() };
}

/** Inverse of parseScheduleInput's conversion — formats a stored UTC ISO timestamp back into the MYT wall-clock value a `datetime-local` input expects, to pre-fill the reschedule form. */
export function formatUtcForScheduleInput(isoUtc: string): string {
  const malaysiaMs = new Date(isoUtc).getTime() + MALAYSIA_UTC_OFFSET_MS;
  const local = new Date(malaysiaMs);
  const pad = (value: number): string => String(value).padStart(2, "0");

  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}
