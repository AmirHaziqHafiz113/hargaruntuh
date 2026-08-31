/**
 * Centralized minimum scheduling interval policy for `web-crawl` (Website)
 * sources — task item 10. Pure, no database. Nothing else in this
 * codebase re-derives "how often is it safe to crawl a retailer's site
 * unattended" — this is the one place that number lives.
 *
 * A website source is fundamentally different from an API-based
 * marketplace source (Shopee): it fetches real HTML pages from a
 * retailer's live server, not a rate-limited-by-contract API. Cheapskit
 * must never become the thing that hammers a retailer's site — hence a
 * MUCH more conservative floor than the existing global interval
 * allowlist (src/operations/scheduler/intervals.ts) otherwise permits
 * (which allows every source, including a hypothetical future API-based
 * one, to run as often as every 15 minutes).
 */

import { WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

/** 6 hours — task's own explicit MVP minimum for Website sources. */
export const MIN_WEBSITE_SCHEDULE_INTERVAL_MINUTES = 360;

/**
 * True when `minutes` is an acceptable scheduling interval for a source of
 * `sourceType`. A `web-crawl` source additionally requires
 * MIN_WEBSITE_SCHEDULE_INTERVAL_MINUTES on top of whatever the caller's
 * own general allowlist check (src/operations/scheduler/intervals.ts's
 * isAllowedScheduleInterval) already required — this function does NOT
 * replace that check, it narrows it further for websites only. Every
 * other source type is unaffected (always true here — the existing
 * allowlist alone continues to govern them).
 */
export function isAllowedScheduleIntervalForSource(minutes: number, sourceType: string): boolean {
  if (sourceType === WEB_CRAWL_SOURCE_TYPE) {
    return minutes >= MIN_WEBSITE_SCHEDULE_INTERVAL_MINUTES;
  }

  return true;
}
