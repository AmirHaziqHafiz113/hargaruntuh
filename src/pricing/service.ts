/**
 * Orchestrates the price analytics module: resolve a listing, read its full
 * price history, and run it through the pure calculation.
 *
 * Server-only: reaches the database through repository.ts. Kept separate from
 * analytics.ts so that file can stay a pure, dependency-free function.
 */

import "server-only";

import { calculatePriceAnalytics } from "./analytics";
import { loadFullPriceHistory, resolveListing } from "./repository";
import type { ListingIdentity, PriceAnalytics } from "./types";

/**
 * Full analytics for one listing, identified by marketplace slug + external
 * product id + variant id.
 *
 * Returns null when no such listing exists — an ordinary "not found" for the
 * caller (see route.ts) to turn into an HTTP 404, not an error.
 */
export async function getPriceAnalytics(
  identity: ListingIdentity
): Promise<PriceAnalytics | null> {
  const listing = await resolveListing(identity);

  if (listing === null) {
    return null;
  }

  const observations = await loadFullPriceHistory(listing.listingId);

  return calculatePriceAnalytics(
    listing.listingId,
    listing.currentPrice,
    observations
  );
}
