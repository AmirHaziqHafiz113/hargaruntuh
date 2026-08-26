/**
 * Pure price-history analytics.
 *
 * No database, no clock, no randomness — the same inputs always produce the
 * same output, which is what makes this independently testable. Everything
 * that touches Supabase lives in repository.ts / service.ts instead.
 */

import type {
  PriceAnalytics,
  PriceState,
  RawPriceObservation,
} from "./types";

/** Two decimal places, applied consistently to every derived (non-pass-through) number. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** `(numerator / denominator) * 100`, rounded — 0 instead of Infinity/NaN when denominator is 0. */
function safePercent(numerator: number, denominator: number): number {
  if (denominator === 0) {
    return 0;
  }

  return round2((numerator / denominator) * 100);
}

/**
 * Sorts defensively by `observedAt` ascending, `id` ascending as a stable
 * tiebreaker. The repository already requests rows in this order, but this
 * function does not trust that — it is meant to be callable directly with
 * hand-built fixtures, and "ordering must be explicit and stable" applies here
 * too, not just at the query.
 */
function toChronological(
  observations: RawPriceObservation[]
): RawPriceObservation[] {
  return [...observations].sort((a, b) => {
    const byTime = Date.parse(a.observedAt) - Date.parse(b.observedAt);

    return byTime !== 0 ? byTime : a.id - b.id;
  });
}

/**
 * Collapses CONSECUTIVE same-price rows into a single state, so duplicate
 * observations (possible from concurrent ingestion) do not inflate the
 * series. A price that recurs LATER, after a different price in between, is
 * NOT collapsed with its earlier occurrence:
 *
 *   899, 899, 649, 649, 899  ->  899, 649, 899   (3 states, not 2)
 */
function collapseConsecutiveDuplicates(
  chronological: RawPriceObservation[]
): PriceState[] {
  const states: PriceState[] = [];

  for (const observation of chronological) {
    const last = states[states.length - 1];

    if (last === undefined || last.price !== observation.price) {
      states.push({ price: observation.price, observedAt: observation.observedAt });
    }
  }

  return states;
}

/**
 * Computes price analytics for one listing from its canonical current price
 * and its raw price-history rows, in any order.
 *
 * `currentPrice` is always taken as given — this function never infers it
 * from history, and never adjusts history to match it. When the latest
 * normalized state disagrees with `currentPrice`, that is reported via
 * `historyMatchesCurrent: false`, and `previousPrice` is still derived purely
 * from the normalized states (the one immediately before the latest one),
 * regardless of that mismatch. Reconciling the two is a data-quality question
 * for the caller, not something this function resolves by guessing.
 */
export function calculatePriceAnalytics(
  listingId: string,
  currentPrice: number,
  rawObservations: RawPriceObservation[]
): PriceAnalytics {
  const chronological = toChronological(rawObservations);
  const states = collapseConsecutiveDuplicates(chronological);

  if (states.length === 0) {
    // No price history at all. Every numeric field still needs a defined,
    // finite value, so this falls back to the canonical current price rather
    // than null/NaN. historyMatchesCurrent is false because there is nothing
    // to compare against, not because anything is known to be wrong.
    return {
      listingId,
      currentPrice,
      previousPrice: null,
      allTimeLow: currentPrice,
      allTimeHigh: currentPrice,
      firstRecordedPrice: currentPrice,
      observations: 0,
      distinctPrices: 0,
      priceChanges: 0,
      savingsVsPrevious: null,
      changePercentVsPrevious: null,
      amountAboveAllTimeLow: 0,
      percentAboveAllTimeLow: 0,
      isAllTimeLow: true,
      hasPreviouslyReachedCurrentPrice: false,
      firstObservedAt: null,
      latestObservedAt: null,
      historyMatchesCurrent: false,
    };
  }

  const latestState = states[states.length - 1];
  const previousState = states.length >= 2 ? states[states.length - 2] : null;
  // Every state except the latest one — used to answer "did the current price
  // occur before now", not just "does any state equal it".
  const earlierStates = states.slice(0, states.length - 1);

  const previousPrice = previousState ? previousState.price : null;

  const prices = states.map((state) => state.price);
  const allTimeLow = Math.min(...prices);
  const allTimeHigh = Math.max(...prices);
  const firstRecordedPrice = states[0].price;

  const distinctPrices = new Set(prices).size;
  const priceChanges = states.length - 1;

  const savingsVsPrevious =
    previousPrice === null ? null : round2(previousPrice - currentPrice);
  const changePercentVsPrevious =
    previousPrice === null
      ? null
      : safePercent(currentPrice - previousPrice, previousPrice);

  const amountAboveAllTimeLow = round2(currentPrice - allTimeLow);
  const percentAboveAllTimeLow = safePercent(amountAboveAllTimeLow, allTimeLow);
  const isAllTimeLow = currentPrice <= allTimeLow;

  const hasPreviouslyReachedCurrentPrice = earlierStates.some(
    (state) => state.price === currentPrice
  );

  return {
    listingId,
    currentPrice,
    previousPrice,
    allTimeLow,
    allTimeHigh,
    firstRecordedPrice,
    observations: rawObservations.length,
    distinctPrices,
    priceChanges,
    savingsVsPrevious,
    changePercentVsPrevious,
    amountAboveAllTimeLow,
    percentAboveAllTimeLow,
    isAllTimeLow,
    hasPreviouslyReachedCurrentPrice,
    firstObservedAt: states[0].observedAt,
    latestObservedAt: latestState.observedAt,
    historyMatchesCurrent: latestState.price === currentPrice,
  };
}
