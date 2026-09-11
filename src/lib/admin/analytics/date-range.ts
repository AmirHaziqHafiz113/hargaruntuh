/**
 * Pure MYT-aware date range resolution for /admin/analytics. No database, no
 * Next.js types — every function takes `now` explicitly so this is
 * deterministic and testable without mocking the system clock.
 *
 * Malaysia Time is a fixed UTC+8 offset with no daylight saving — safe to
 * hard-code without a timezone library, same rule already established in
 * src/lib/admin/dashboard.ts (startOfTodayInMalaysia is reproduced here so
 * this module has no dependency on the overview dashboard; that module
 * could be pointed at this one later, but this task does not touch its
 * already-working code).
 *
 * -----------------------------------------------------------------------------
 * Semantics — read before changing
 * -----------------------------------------------------------------------------
 *   "today" — the Asia/Kuala_Lumpur CALENDAR day: from local midnight to now.
 *   "7d" / "30d" / "90d" — ROLLING windows ending now (now - Nd -> now), NOT
 *     calendar-aligned. Matches the existing `last7Days` semantics already
 *     shipped on /admin (src/lib/admin/dashboard.ts) — this task's own
 *     instruction to "be consistent" is satisfied by reusing that exact
 *     convention rather than inventing a second one.
 *   "custom" — an explicit [from, to] pair from the URL, inclusive of both
 *     calendar days in Asia/Kuala_Lumpur (from 00:00 MYT on `from` to 24:00
 *     MYT — i.e. the instant `to` ends). Rejected (falls back to "30d") when
 *     malformed, when `from` is after `to`, when `from` is in the future, or
 *     when the span exceeds MAX_CUSTOM_RANGE_DAYS — an explicit, defensive
 *     bound against an unbounded historical scan, not a business rule.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Malaysia Time is a fixed UTC+8 offset with no daylight saving — safe to hard-code without a timezone library. */
export const MALAYSIA_UTC_OFFSET_MS = 8 * HOUR_MS;

export const ANALYTICS_RANGE_PRESETS = ["today", "7d", "30d", "90d", "custom"] as const;
export type AnalyticsRangePreset = (typeof ANALYTICS_RANGE_PRESETS)[number];
export const DEFAULT_ANALYTICS_RANGE_PRESET: AnalyticsRangePreset = "30d";

/** A half-open [start, end) instant range, both ISO 8601 UTC. */
export interface DateRange {
  start: string;
  end: string;
}

export interface AnalyticsDateRange {
  /** The preset actually in effect — may differ from what was requested when a custom range failed validation (see resolveAnalyticsDateRange). */
  preset: AnalyticsRangePreset;
  range: DateRange;
  /** Echoes the requested custom bounds, only when preset === "custom" and they were valid — for re-populating the date-range form. */
  customFrom?: string;
  customTo?: string;
}

/** Start of "today" in Malaysia Time, expressed as the equivalent UTC instant. */
export function startOfTodayInMalaysia(now: Date): Date {
  const malaysiaLocal = new Date(now.getTime() + MALAYSIA_UTC_OFFSET_MS);
  const malaysiaMidnightLocal = Date.UTC(
    malaysiaLocal.getUTCFullYear(),
    malaysiaLocal.getUTCMonth(),
    malaysiaLocal.getUTCDate()
  );

  return new Date(malaysiaMidnightLocal - MALAYSIA_UTC_OFFSET_MS);
}

/** End of the Malaysia Time calendar day `date` falls on (i.e. the instant the NEXT day begins) — used as the exclusive upper bound for a custom range's `to` day. */
function endOfDayInMalaysia(date: Date): Date {
  return new Date(startOfTodayInMalaysia(date).getTime() + DAY_MS);
}

function resolveTodayWindow(now: Date): DateRange {
  return { start: startOfTodayInMalaysia(now).toISOString(), end: now.toISOString() };
}

function resolveRollingWindow(now: Date, days: number): DateRange {
  return { start: new Date(now.getTime() - days * DAY_MS).toISOString(), end: now.toISOString() };
}

const MAX_CUSTOM_RANGE_DAYS = 366;

export interface CustomRangeInput {
  from?: string;
  to?: string;
}

type CustomRangeResult = { ok: true; range: DateRange } | { ok: false };

/**
 * Validates and resolves a custom [from, to] day pair. `from`/`to` are plain
 * date strings (e.g. "2026-08-01") interpreted as Asia/Kuala_Lumpur calendar
 * days. Fails closed (`{ ok: false }`) for: a missing bound, an unparseable
 * date, `from` after `to`, `from` in the future, or a span over
 * MAX_CUSTOM_RANGE_DAYS. `to` in the future is NOT an error — it is clamped
 * to `now`, since "today" is always a valid end of a custom range in
 * progress.
 */
function resolveCustomRange(input: CustomRangeInput, now: Date): CustomRangeResult {
  if (!input.from || !input.to) {
    return { ok: false };
  }

  const fromDate = new Date(input.from);
  const toDate = new Date(input.to);

  if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
    return { ok: false };
  }

  const start = startOfTodayInMalaysia(fromDate);
  const requestedEnd = endOfDayInMalaysia(toDate);

  if (start.getTime() > now.getTime()) {
    return { ok: false };
  }

  if (start.getTime() >= requestedEnd.getTime()) {
    return { ok: false };
  }

  if (requestedEnd.getTime() - start.getTime() > MAX_CUSTOM_RANGE_DAYS * DAY_MS) {
    return { ok: false };
  }

  const end = requestedEnd.getTime() > now.getTime() ? now : requestedEnd;

  return { ok: true, range: { start: start.toISOString(), end: end.toISOString() } };
}

/**
 * The equal-length window immediately preceding `range` — e.g. for a
 * selected "last 30 days" range, this is the 30 days before that. Used only
 * for the optional KPI "vs previous period" comparison (task section 4):
 * an EXACT, cheap `count:exact head:true` query needs no row transfer, so
 * computing this comparison costs nothing extra beyond one more count.
 */
export function previousPeriodRange(range: DateRange): DateRange {
  const durationMs = new Date(range.end).getTime() - new Date(range.start).getTime();

  return {
    start: new Date(new Date(range.start).getTime() - durationMs).toISOString(),
    end: range.start,
  };
}

/**
 * The one function that turns a requested preset (+ custom bounds, when
 * relevant) into an actual, safe DateRange. An invalid custom range falls
 * back to DEFAULT_ANALYTICS_RANGE_PRESET ("30d") — matching this task's
 * "invalid values fall back safely" rule — never a thrown error, never an
 * unbounded range.
 */
export function resolveAnalyticsDateRange(
  preset: AnalyticsRangePreset,
  custom: CustomRangeInput,
  now: Date = new Date()
): AnalyticsDateRange {
  switch (preset) {
    case "today":
      return { preset, range: resolveTodayWindow(now) };
    case "7d":
      return { preset, range: resolveRollingWindow(now, 7) };
    case "30d":
      return { preset, range: resolveRollingWindow(now, 30) };
    case "90d":
      return { preset, range: resolveRollingWindow(now, 90) };
    case "custom": {
      const result = resolveCustomRange(custom, now);

      if (result.ok) {
        return { preset: "custom", range: result.range, customFrom: custom.from, customTo: custom.to };
      }

      return { preset: DEFAULT_ANALYTICS_RANGE_PRESET, range: resolveRollingWindow(now, 30) };
    }
  }
}

// -----------------------------------------------------------------------------
// Trend buckets
// -----------------------------------------------------------------------------

export type TrendGranularity = "hour" | "day";

/** Hourly for "today" (a single calendar day — enough buckets to be useful, never too many), daily for every other preset including "custom". */
export function granularityForPreset(preset: AnalyticsRangePreset): TrendGranularity {
  return preset === "today" ? "hour" : "day";
}

export interface TrendBucket {
  /** ISO 8601 UTC instant the bucket starts at. */
  bucketStart: string;
  count: number;
}

function toMalaysiaLocalMs(utcMs: number): number {
  return utcMs + MALAYSIA_UTC_OFFSET_MS;
}

/** Defensive cap on bucket count — guards against a misused granularity producing thousands of empty buckets (e.g. hourly over a year-long custom range), never actually reached by granularityForPreset's own rule. */
const MAX_TREND_BUCKETS = 800;

/**
 * Buckets `clickedAtIsoTimestamps` into MYT-aligned hour/day buckets
 * spanning `range`, filling every bucket in between with a real 0 rather
 * than a gap — a trend line needs a complete, gap-free series. A timestamp
 * outside `range` (should not happen given the caller queries by the same
 * range, but this is defensive) is silently not counted.
 */
export function buildTrendBuckets(
  clickedAtIsoTimestamps: readonly string[],
  range: DateRange,
  granularity: TrendGranularity
): TrendBucket[] {
  const bucketMs = granularity === "hour" ? HOUR_MS : DAY_MS;
  const startLocal = Math.floor(toMalaysiaLocalMs(new Date(range.start).getTime()) / bucketMs) * bucketMs;
  const endLocal = toMalaysiaLocalMs(new Date(range.end).getTime());

  const bucketStarts: number[] = [];

  for (let t = startLocal; t < endLocal && bucketStarts.length < MAX_TREND_BUCKETS; t += bucketMs) {
    bucketStarts.push(t);
  }

  const counts = new Map<number, number>(bucketStarts.map((t) => [t, 0]));

  for (const iso of clickedAtIsoTimestamps) {
    const localMs = toMalaysiaLocalMs(new Date(iso).getTime());
    const bucketLocalStart = Math.floor(localMs / bucketMs) * bucketMs;
    const existing = counts.get(bucketLocalStart);

    if (existing !== undefined) {
      counts.set(bucketLocalStart, existing + 1);
    }
  }

  return bucketStarts.map((localStart) => ({
    bucketStart: new Date(localStart - MALAYSIA_UTC_OFFSET_MS).toISOString(),
    count: counts.get(localStart) ?? 0,
  }));
}

// -----------------------------------------------------------------------------
// Daily total+unique series (task section 11: "one simple daily-click chart/table for last 30 days")
// -----------------------------------------------------------------------------

export interface DailyClickSeriesRecord {
  clickedAt: string;
  /** src/lib/go/visitor-hash.ts's daily-rotating hash, or null when unavailable. */
  visitorHash: string | null;
}

export interface DailyClickSeriesEntry {
  /** YYYY-MM-DD, Asia/Kuala_Lumpur calendar day. */
  date: string;
  totalClicks: number;
  uniqueClicks: number;
}

function malaysiaDateLabel(utcMs: number): string {
  const local = new Date(toMalaysiaLocalMs(utcMs));

  return `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, "0")}-${String(local.getUTCDate()).padStart(2, "0")}`;
}

/**
 * Buckets `records` into MYT calendar days spanning the last `days` days
 * (inclusive of today), oldest first — every day in the window appears,
 * even a day with zero clicks (a real 0, never a gap), same "gap-free
 * series" convention as buildTrendBuckets above. `uniqueClicks` per day is
 * COUNT(DISTINCT visitorHash) for that day only — a visitor active on two
 * different days counts once on EACH of those days (an unrelated,
 * different hash each day, by visitor-hash.ts's own daily-rotation
 * design), never merged across days.
 */
export function buildDailyClickSeries(records: readonly DailyClickSeriesRecord[], days: number, now: Date): DailyClickSeriesEntry[] {
  const todayLocalStart = Math.floor(toMalaysiaLocalMs(startOfTodayInMalaysia(now).getTime()) / DAY_MS) * DAY_MS;
  const dayBuckets: number[] = [];

  for (let i = days - 1; i >= 0; i -= 1) {
    dayBuckets.push(todayLocalStart - i * DAY_MS);
  }

  const totals = new Map<number, number>(dayBuckets.map((d) => [d, 0]));
  const visitorsByDay = new Map<number, Set<string>>(dayBuckets.map((d) => [d, new Set<string>()]));

  for (const record of records) {
    const localMs = toMalaysiaLocalMs(new Date(record.clickedAt).getTime());
    const dayStart = Math.floor(localMs / DAY_MS) * DAY_MS;
    const existingTotal = totals.get(dayStart);

    if (existingTotal === undefined) {
      continue;
    }

    totals.set(dayStart, existingTotal + 1);

    if (record.visitorHash) {
      visitorsByDay.get(dayStart)?.add(record.visitorHash);
    }
  }

  return dayBuckets.map((dayStart) => ({
    date: malaysiaDateLabel(dayStart - MALAYSIA_UTC_OFFSET_MS),
    totalClicks: totals.get(dayStart) ?? 0,
    uniqueClicks: visitorsByDay.get(dayStart)?.size ?? 0,
  }));
}

// -----------------------------------------------------------------------------
// Range-consistent daily total+unique series (Admin Analytics redesign,
// task section 17: "all charts and tables on the current page must use the
// SAME selected analytics period")
// -----------------------------------------------------------------------------

/**
 * Same total+unique-per-day shape as buildDailyClickSeries, but bucketed
 * over an ARBITRARY `range` (the page's own currently-selected filter)
 * rather than always the last 30 days ending "now" — this is what makes the
 * Overview line chart and the Sources "Daily Clicks" table agree with the
 * KPI cards and every other view on the same page. Takes `records` that the
 * caller already fetched for that exact range (the shared bounded click
 * fetch every other view on this page also derives from), so this adds a
 * pure computation, never a new query. Gap-filled with real zeros, same as
 * every other bucketing function in this module. Bounded at
 * MAX_TREND_BUCKETS days, same defensive cap as buildTrendBuckets.
 */
export function buildRangeDailySeries(records: readonly DailyClickSeriesRecord[], range: DateRange): DailyClickSeriesEntry[] {
  const startLocal = Math.floor(toMalaysiaLocalMs(new Date(range.start).getTime()) / DAY_MS) * DAY_MS;
  const endLocal = toMalaysiaLocalMs(new Date(range.end).getTime());

  const dayStarts: number[] = [];

  for (let t = startLocal; t < endLocal && dayStarts.length < MAX_TREND_BUCKETS; t += DAY_MS) {
    dayStarts.push(t);
  }

  const totals = new Map<number, number>(dayStarts.map((d) => [d, 0]));
  const visitorsByDay = new Map<number, Set<string>>(dayStarts.map((d) => [d, new Set<string>()]));

  for (const record of records) {
    const localMs = toMalaysiaLocalMs(new Date(record.clickedAt).getTime());
    const dayStart = Math.floor(localMs / DAY_MS) * DAY_MS;
    const existingTotal = totals.get(dayStart);

    if (existingTotal === undefined) {
      continue;
    }

    totals.set(dayStart, existingTotal + 1);

    if (record.visitorHash) {
      visitorsByDay.get(dayStart)?.add(record.visitorHash);
    }
  }

  return dayStarts.map((dayStart) => ({
    date: malaysiaDateLabel(dayStart - MALAYSIA_UTC_OFFSET_MS),
    totalClicks: totals.get(dayStart) ?? 0,
    uniqueClicks: visitorsByDay.get(dayStart)?.size ?? 0,
  }));
}
