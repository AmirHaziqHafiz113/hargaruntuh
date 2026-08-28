/**
 * Pure derivation of the two price-history facts src/alerts/evaluation.ts
 * needs: the previous DISTINCT price, and the all-time low PRIOR to the
 * current observation. No database.
 *
 * Deliberately separate from src/pricing/analytics.ts's calculatePriceAnalytics:
 * that module's `allTimeLow` is the minimum across EVERY observation
 * INCLUDING the current one (so `isAllTimeLow` uses `<=`, i.e. "at or below"
 * — the right question for a product page badge). This module's
 * `priorAllTimeLow` deliberately EXCLUDES the current observation, because
 * evaluation.ts's "new_all_time_low" trigger needs the stricter question "is
 * this price BELOW every price that came before it" — a repeat of the
 * existing record must never re-trigger (see evaluation.ts's own tests).
 *
 * Mirrors src/deals/score.ts's findPreviousDistinctPrice exactly for the
 * `previousDistinctPrice` half (same "locate the most recent observation
 * matching currentPrice, then walk further back" logic), computed in the
 * same pass as `priorAllTimeLow` so both facts are guaranteed to agree on
 * what "prior to now" means, rather than two independently-implemented
 * walks risking subtle drift.
 */

export interface PriceObservationLike {
  price: number;
}

export interface DerivedPriceState {
  previousDistinctPrice: number | null;
  priorAllTimeLow: number | null;
}

/**
 * `observationsNewestFirst` must be ordered newest-first (the same
 * convention src/deals/repository.ts's loadRecentPriceHistory already
 * returns). Both fields come back null when history does not yet reflect
 * `currentPrice` at all (nothing to trust — same reasoning as
 * findPreviousDistinctPrice) or when there is nothing older than the
 * observation matching it (the first-ever observation case).
 */
export function derivePriceStateContext(
  observationsNewestFirst: readonly PriceObservationLike[],
  currentPrice: number
): DerivedPriceState {
  const startIndex = observationsNewestFirst.findIndex((observation) => observation.price === currentPrice);

  if (startIndex === -1) {
    return { previousDistinctPrice: null, priorAllTimeLow: null };
  }

  const older = observationsNewestFirst.slice(startIndex + 1);

  if (older.length === 0) {
    return { previousDistinctPrice: null, priorAllTimeLow: null };
  }

  const firstDifferent = older.find((observation) => observation.price !== currentPrice);

  return {
    previousDistinctPrice: firstDifferent?.price ?? null,
    priorAllTimeLow: Math.min(...older.map((observation) => observation.price)),
  };
}
