/**
 * Affiliate separation. A retailer's affiliate state NEVER decides whether its price is evidence (see
 * pricing/compare.ts — evidence eligibility is a separate registry field). Monetization is a property of a LISTING that
 * actually carries an affiliate link; only such listings can receive monetization metadata.
 */

import type { CrossRetailerComparison } from "../pricing/compare";
import type { RetailerListingView } from "../pricing/types";
import type { AffiliateState, RetailerDefinition } from "../types";

export const isMonetizable = (view: Pick<RetailerListingView, "affiliateUrlPresent">): boolean => view.affiliateUrlPresent;

export interface OfferChoice {
  listingId: string;
  retailerName: string;
  price: number;
}

export interface BestOffers {
  BEST_PRICE: OfferChoice | null;
  BEST_MONETIZABLE: OfferChoice | null;
  /** True when the cheapest valid listing is not the cheapest monetizable one — reported, never hidden. */
  differs: boolean;
  /** How much more the best monetizable listing costs than the best price (RM / %), when they differ. */
  monetizableGap: { rm: number; pct: number } | null;
  note: string;
}

/** Cheapest valid listing vs cheapest valid listing that actually has an affiliate link. Does not change any deal behaviour. */
export function chooseBestOffers(comparison: CrossRetailerComparison): BestOffers {
  const valid = comparison.listings.filter((entry) => entry.priceExclusion === null).map((entry) => entry.view).sort((a, b) => a.currentPrice - b.currentPrice || a.listingId.localeCompare(b.listingId));
  const toChoice = (view: RetailerListingView | undefined): OfferChoice | null => (view ? { listingId: view.listingId, retailerName: view.retailerName, price: view.currentPrice } : null);
  const best = valid[0];
  const monetizable = valid.find(isMonetizable);
  const differs = best !== undefined && monetizable !== undefined && best.listingId !== monetizable.listingId;
  const gapRm = differs ? Math.round((monetizable!.currentPrice - best.currentPrice) * 100) / 100 : 0;

  return {
    BEST_PRICE: toChoice(best),
    BEST_MONETIZABLE: toChoice(monetizable),
    differs,
    monetizableGap: differs ? { rm: gapRm, pct: best.currentPrice > 0 ? Math.round((gapRm / best.currentPrice) * 1000) / 10 : 0 } : null,
    note: !best ? "No valid listing." : !monetizable ? "No valid listing carries an affiliate link — the cheapest offer cannot earn anything." : differs ? "The cheapest offer is not the cheapest monetizable one." : "The cheapest offer is also monetizable.",
  };
}

export type AffiliateCoverageRow = { retailerId: string; displayName: string; state: AffiliateState; evidenceEligible: boolean; role: "monetizable" | "evidence_only" | "no_affiliate_support" };

/** Per-retailer affiliate role for the admin coverage table (registry-level; listing-level truth is isMonetizable). */
export function affiliateCoverage(defs: readonly RetailerDefinition[]): AffiliateCoverageRow[] {
  return defs.map((def) => ({
    retailerId: def.id,
    displayName: def.displayName,
    state: def.affiliate.state,
    evidenceEligible: def.evidenceEligible,
    role: def.affiliate.state === "NO_AFFILIATE" || def.affiliate.state === "UNKNOWN" ? (def.evidenceEligible ? "evidence_only" : "no_affiliate_support") : "monetizable",
  }));
}
