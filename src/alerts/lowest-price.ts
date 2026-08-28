/**
 * Pure product-level price policy for price alerts. No database.
 *
 * -----------------------------------------------------------------------------
 * Product vs. listing alerts — the policy this task asks to think through
 * -----------------------------------------------------------------------------
 * A canonical Cheapskit product can have several marketplace listings at
 * different prices. A PRODUCT-level alert (no specific `listing_id`) must
 * never silently mix those prices together — it evaluates against the
 * LOWEST currently active listing price for that product, full stop, the
 * same "cheapest available right now" fact the product page's own price
 * panel already leads with (see selectPrimaryListing's price-sorted
 * fallback, src/lib/products/selection.ts). This is a DIFFERENT selection
 * from selectPrimaryListing, which can rank by active-deal score instead of
 * raw price — an alert is about price, so it always uses this function, not
 * that one.
 *
 * A LISTING-specific alert (an explicit `listing_id`) instead tracks exactly
 * one marketplace's price and ignores every other listing entirely — see
 * evaluate-service.ts, which branches on whether the alert row has a
 * `listing_id`.
 */

interface ListingPrice {
  listingId: string;
  currentPrice: number;
}

/**
 * The active listing with the lowest current price, or null when there are
 * no active listings at all. Ties break on `listingId` ascending — a
 * deterministic, arbitrary-but-stable choice (mirrors the same
 * tie-break convention used throughout this codebase, e.g.
 * src/lib/products/search-query.ts's selectBestActiveDeal).
 */
export function selectLowestActiveListingPrice(listings: readonly ListingPrice[]): ListingPrice | null {
  if (listings.length === 0) {
    return null;
  }

  return [...listings].sort((a, b) => {
    const priceDiff = a.currentPrice - b.currentPrice;

    return priceDiff !== 0 ? priceDiff : a.listingId.localeCompare(b.listingId);
  })[0];
}
