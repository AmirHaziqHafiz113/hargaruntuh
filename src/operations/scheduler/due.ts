/**
 * Pure scheduled-source eligibility check. No database, no clock beyond the
 * `now` parameter — src/operations/scheduler/run-due-sources.ts supplies the
 * already-loaded `data_sources` row and calls this before ever attempting a
 * claim.
 *
 * This mirrors src/operations/imports/preconditions.ts's shape, but for the
 * scheduling question specifically: it reuses `getSourceSchedulingCapability`
 * from the same approved registry (src/ingestion/registry.ts) rather than
 * re-deciding "is this adapter registered, environment-allowed, AND opted
 * into scheduling" a second way. In particular this is how 'local-fixture'
 * is correctly excluded even if some future bug ever set
 * `schedule_enabled = true` on it — the registry's own `schedulingAllowed:
 * false` is the actual, enforced backstop, not merely the admin action that
 * is supposed to prevent enabling it in the first place.
 *
 * Deliberately does NOT check for an in-flight import_runs row. That is a
 * database read, not a pure decision, and migration 0007's partial unique
 * index is the authoritative overlap guard regardless — runRegisteredSource()
 * (called after a successful claim) already reports "source_busy" on its
 * own. Checking it here too would just be a second, redundant, racy copy of
 * the same fact. See the module doc on run-due-sources.ts.
 *
 * `getSchedulingCapability` is injectable (defaulting to the real registry
 * check) purely for testability: today's registry has exactly one entry
 * (`local-fixture`), which is deliberately never schedulable, so no real
 * slug can exercise this function's "otherwise-eligible" paths without a
 * fake — see due.test.ts.
 */

import { getSourceSchedulingCapability } from "@/ingestion/registry";
import { WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

import { MIN_SCHEDULE_INTERVAL_MINUTES } from "./config";

export interface ScheduledSourceEligibilityInput {
  isActive: boolean;
  slug: string;
  /**
   * `data_sources.source_type` — checked explicitly below so that
   * `source_type = 'web-crawl'` can NEVER be due through this path, even if
   * `schedule_enabled` was left `true` on an existing production row (see
   * this module's own doc). Website retailers' only automatic acquisition
   * path is the AI Scout + deal-watcher (src/watcher/*, run-due-deal-watch-
   * pages.ts) — never this legacy catalogue-wide collector.
   */
  sourceType: string;
  scheduleEnabled: boolean;
  scheduleIntervalMinutes: number | null;
  /** ISO timestamp, or null if scheduling was never configured for this source. */
  nextRunAt: string | null;
}

/**
 * A source is due only if it is active, is NOT a web-crawl (website)
 * retailer — see sourceType's own doc, and the module doc above — scheduling
 * is enabled, its interval is a valid, non-degenerate value, its next
 * occurrence has actually arrived, and the registry confirms it is
 * registered, environment-allowed, AND explicitly opted into scheduling.
 */
export function isSourceDueToRun(
  input: ScheduledSourceEligibilityInput,
  now: Date = new Date(),
  getSchedulingCapability: (slug: string) => { schedulable: boolean } = getSourceSchedulingCapability
): boolean {
  if (!input.isActive) {
    return false;
  }

  // Explicit, load-bearing guard (not merely incidental via the static
  // registry never containing a web-crawl slug): website retailers' one
  // automatic acquisition path is scanRetailerForDeals + the deal watcher,
  // never this recurring catalogue-wide collector. See run-due-sources.ts's
  // query-level filter for the redundant first line of defense.
  if (input.sourceType === WEB_CRAWL_SOURCE_TYPE) {
    return false;
  }

  if (!input.scheduleEnabled) {
    return false;
  }

  if (input.scheduleIntervalMinutes === null || input.scheduleIntervalMinutes < MIN_SCHEDULE_INTERVAL_MINUTES) {
    return false;
  }

  if (input.nextRunAt === null) {
    return false;
  }

  const nextRunMs = Date.parse(input.nextRunAt);

  if (!Number.isFinite(nextRunMs) || nextRunMs > now.getTime()) {
    return false;
  }

  return getSchedulingCapability(input.slug).schedulable;
}
