/**
 * Cross-batch recent-analysis reuse (task Part B section 9).
 *
 * src/shopee/recheck.ts already has a "price unchanged + still in stock +
 * market benchmark not yet due -> skip Tavily/DeepSeek entirely" gate for
 * its OWN scheduled-recheck flow. That gate only ever runs on a due-window
 * schedule (every ~3h, per listDueActiveShopeeDeals) — it never helps a
 * brand-new `analyzeShopeeAffiliateLink` call made moments (or a new batch)
 * after the last one, e.g. an admin re-pasting the same link, or a bulk
 * queue re-run that happens to include a product already analysed in a
 * PREVIOUS, separate batch.
 *
 * This module applies the identical decision at that earlier call site
 * (the top of runShopeeDealPipeline, see analyze.ts), deliberately
 * importing recheck.ts's own `isMarketRefreshDue`/`extractMarketCheckedAt`
 * rather than re-deriving the freshness rule — one definition, two call
 * sites, never two competing notions of "is this still fresh."
 */

import { extractMarketCheckedAt, isMarketRefreshDue } from "./recheck";

export interface RecentAnalysisReuseInput {
  currentPrice: number;
  storedCurrentPrice: number | null;
  availability: string | null;
  /** The previous deal's stored `reason` JSONB (deal-write.ts) — read for its `marketBenchmarkVerifiedAt`/`marketBenchmarkRefreshAttemptedAt` freshness markers only. */
  reason: unknown;
  now?: Date;
}

/**
 * True only when nothing that would change the deal's outcome has moved:
 * the Shopee price is identical to what was last analysed, the product is
 * still in stock (from a FRESH, factual capture — the capture itself is
 * never skipped, see resolveShopeeManualFacts's own doc), and the market
 * benchmark evidence backing the previously-stored verdict has not yet gone
 * stale. Every condition here already exists elsewhere in this codebase
 * (recheck.ts's freshness gate, deal-filter.ts's availability check) — this
 * function only decides whether to SKIP recomputing them, never whether a
 * deal qualifies. No new deal criterion is introduced.
 */
export function canReuseRecentAnalysis(input: RecentAnalysisReuseInput): boolean {
  if (input.storedCurrentPrice === null || input.currentPrice !== input.storedCurrentPrice) {
    return false;
  }

  if (input.availability !== "in_stock") {
    return false;
  }

  const marketCheckedAt = extractMarketCheckedAt(input.reason);

  return !isMarketRefreshDue(marketCheckedAt, input.now ?? new Date());
}
