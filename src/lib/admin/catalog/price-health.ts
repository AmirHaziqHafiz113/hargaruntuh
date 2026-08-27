/**
 * Pure price-history health derivation for /admin/listings. No database, no
 * batching logic here — src/lib/admin/catalog/listings.ts fetches history in
 * one bounded batch query and calls this once per listing against its own
 * slice.
 *
 * Reuses `calculatePriceAnalytics` (src/pricing/analytics.ts) rather than
 * re-implementing the "collapse consecutive duplicate observations" rule a
 * second time. Two of its fields map DIRECTLY onto what this task calls
 * different names for, which is worth spelling out precisely:
 *
 *   - `PriceAnalytics.previousPrice` IS `previousDistinctPrice`.
 *   - `PriceAnalytics.latestObservedAt` is the timestamp the CURRENT
 *     collapsed price state began (see PriceState's own doc comment in
 *     src/pricing/types.ts: "the timestamp of the FIRST raw observation that
 *     established this state") — that is exactly this task's
 *     `lastPriceChangeAt`, NOT "the most recent raw observation seen".
 *
 * This task's OWN `latestObservedAt` (used for staleness) is a genuinely
 * different, simpler value: the newest raw observation's timestamp,
 * regardless of whether that observation changed the price. That value is
 * computed here directly from the raw rows, since `calculatePriceAnalytics`
 * has no reason to expose it.
 */

import { calculatePriceAnalytics } from "@/pricing/analytics";
import type { RawPriceObservation } from "@/pricing/types";

import type { ListingPriceHealth } from "./types";

/** MVP threshold, documented per the task: no observation in the last 24 hours reads as "stale". This is about DATA FRESHNESS, not a claim that the marketplace price is wrong. */
export const STALE_OBSERVATION_THRESHOLD_MS = 24 * 60 * 60 * 1000;

const EMPTY_HEALTH: ListingPriceHealth = {
  observationCount: 0,
  latestObservedAt: null,
  previousDistinctPrice: null,
  lastPriceChangeAt: null,
  historyMatchesCurrent: false,
  isStale: false,
};

/**
 * Derives one listing's price-history health from its (already fetched)
 * raw observations. `now` is injectable for determinism in callers/tests;
 * defaults to the real clock.
 */
export function calculateListingPriceHealth(
  listingId: string,
  currentPrice: number,
  rawObservations: RawPriceObservation[],
  now: Date = new Date()
): ListingPriceHealth {
  if (rawObservations.length === 0) {
    // Zero observations is "no history", a distinct condition from "stale"
    // (which requires having observed something, just not recently) — see
    // ADMIN_PRICE_HEALTH_FILTERS's own "no-history" vs "stale" split.
    return EMPTY_HEALTH;
  }

  const analytics = calculatePriceAnalytics(listingId, currentPrice, rawObservations);

  let latestObservedAt = rawObservations[0].observedAt;

  for (const observation of rawObservations) {
    if (observation.observedAt > latestObservedAt) {
      latestObservedAt = observation.observedAt;
    }
  }

  const isStale = now.getTime() - new Date(latestObservedAt).getTime() > STALE_OBSERVATION_THRESHOLD_MS;

  return {
    observationCount: analytics.observations,
    latestObservedAt,
    previousDistinctPrice: analytics.previousPrice,
    lastPriceChangeAt: analytics.latestObservedAt,
    historyMatchesCurrent: analytics.historyMatchesCurrent,
    isStale,
  };
}
