/**
 * Pure selection of the one listing that represents a product prominently on
 * its page. No database, no clock — the same input always produces the same
 * output.
 */

import type { PublicProductListing } from "./types";

/**
 * Deterministic rule:
 *
 * 1. If any listing has a currently active deal, only those are considered.
 * 2. Among listings with an active deal, the highest deal score wins.
 * 3. Otherwise (no listing has an active deal), the lowest current price wins.
 * 4. Ties at either step break on `listingId` ascending — never on
 *    marketplace, so no marketplace is ever implicitly preferred.
 *
 * Returns null only when there are no listings at all.
 */
export function selectPrimaryListing(
  listings: PublicProductListing[]
): PublicProductListing | null {
  if (listings.length === 0) {
    return null;
  }

  const withActiveDeal = listings.filter((listing) => listing.activeDeal !== null);
  const rankByScore = withActiveDeal.length > 0;
  const candidates = rankByScore ? withActiveDeal : listings;

  const ranked = [...candidates].sort((a, b) => {
    const primaryDiff = rankByScore
      ? (b.activeDeal?.score ?? 0) - (a.activeDeal?.score ?? 0)
      : a.currentPrice - b.currentPrice;

    return primaryDiff !== 0 ? primaryDiff : a.listingId.localeCompare(b.listingId);
  });

  return ranked[0];
}
