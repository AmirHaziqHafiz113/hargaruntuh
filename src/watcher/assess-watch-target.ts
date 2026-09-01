/**
 * assessDealWatchTarget — task item 2's own explicit "sale page != watch
 * target" gate. Pure — no database, no network. Generic across every
 * web-crawl retailer (never Senheng-specific): every signal here is a
 * structural URL-token check or a count of already-extracted, already-
 * structured evidence (product-card-extractor.ts), never a retailer-named
 * pattern.
 *
 * Root cause this exists to fix: `discovered_pages.page_type = 'sale'`
 * alone is a URL-only guess (discovery/classify.ts) that intentionally
 * runs its sale-token check BEFORE its own negative-route check — correct
 * for Phase 2 discovery's own purpose, wrong for "should the watcher
 * continuously check this page" (see matchesNegativeRouteSignal's own doc
 * in classify.ts for the full reasoning). A page like
 * `/promotions/cashback-terms-and-conditions/` is `page_type = 'sale'`
 * today, but is clearly not a product collection.
 *
 * Decision, in order:
 *   1. A negative URL/route signal (terms, guide, FAQ, learn-more, ...) is
 *      a HARD veto — no amount of incidental product-card evidence (e.g. a
 *      "you may also like" widget on an article page) overrides it.
 *   2. Otherwise, POSITIVE structural evidence is required: either enough
 *      distinct JSON-LD Product/ItemList entries, or enough distinct
 *      product-classified links. A page with neither (a bare informational/
 *      campaign page with no real product collection) is rejected even
 *      without a matching negative URL token — this is what generically
 *      catches "cashback campaign" / "catalogue promotion" style pages
 *      that have no obvious negative URL wording at all.
 */

import { matchesNegativeRouteSignal } from "@/ingestion/adapters/web-crawl/discovery/classify";

/** Distinct JSON-LD Product/ItemList entries at or above this count are trusted as "this is a real product collection" on their own. */
export const MIN_STRUCTURED_PRODUCTS_FOR_HUB = 2;

/** Distinct product-classified links at or above this count are trusted as "this looks like a product collection" even with zero structured data. */
export const MIN_PRODUCT_LINKS_FOR_HUB = 3;

export interface AssessDealWatchTargetInput {
  pathname: string;
  productLinkCount: number;
  structuredProductCount: number;
}

export type DealWatchTargetAssessment = { watchable: true; reason: string } | { watchable: false; reason: string };

export function assessDealWatchTarget(input: AssessDealWatchTargetInput): DealWatchTargetAssessment {
  const negative = matchesNegativeRouteSignal(input.pathname);

  if (negative) {
    return {
      watchable: false,
      reason: `URL reads as an informational/utility page (matched "${negative[0]}"), not a deal/product hub`,
    };
  }

  if (input.structuredProductCount >= MIN_STRUCTURED_PRODUCTS_FOR_HUB) {
    return { watchable: true, reason: `${input.structuredProductCount} structured Product/ItemList entries found` };
  }

  if (input.productLinkCount >= MIN_PRODUCT_LINKS_FOR_HUB) {
    return { watchable: true, reason: `${input.productLinkCount} product-classified links found` };
  }

  return {
    watchable: false,
    reason: "No meaningful product-collection evidence (too few product links, no structured product data)",
  };
}
