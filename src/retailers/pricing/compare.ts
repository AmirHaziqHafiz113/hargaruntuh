/**
 * Deterministic cross-retailer price intelligence for ONE canonical product.
 *
 * Two views, never mixed up:
 *   - PRICE COMPARISON (`all`): every valid current listing, one price per merchant — what a shopper could pay anywhere.
 *   - INDEPENDENT EVIDENCE (`evidence`): only evidence-grade listings (exact-match identity, fresh, in stock, evidence-eligible
 *     retailer, a DIFFERENT retailer group from the focus listing), one per group. These feed Stage 11's own
 *     computeMarketStats — so confidence, freshness, outlier and retailer-count rules are exactly Stage 11's, not a
 *     competing algorithm. Several listings from the same merchant/group count once. Seller original prices are never read.
 */

import { computeMarketStats } from "@/intelligence/market-stats";
import type { MarketStats, ObservationInput } from "@/intelligence/types";

import { classifyCrossRetailerMatch } from "../identity/cross-match";
import { retailerGroup } from "../registry";
import type { ClassifiedListing, ListingExclusion, RetailerListingView } from "./types";

export const MAX_LISTING_AGE_HOURS = 72;
const HOUR_MS = 3_600_000;

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;

  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 1 ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 100) / 100;
};

const r2 = (value: number): number => Math.round(value * 100) / 100;

export interface PriceStats {
  count: number;
  lowest: number | null;
  median: number | null;
  highest: number | null;
  spread: number | null;
}

function stats(prices: number[]): PriceStats {
  if (prices.length === 0) return { count: 0, lowest: null, median: null, highest: null, spread: null };

  const lowest = Math.min(...prices);
  const highest = Math.max(...prices);

  return { count: prices.length, lowest, median: median(prices), highest, spread: r2(highest - lowest) };
}

export interface CrossRetailerComparison {
  productId: string;
  focusListingId: string | null;
  listings: ClassifiedListing[];
  /** All valid listings, one (cheapest) per merchant/retailer group. */
  all: PriceStats & { retailerGroups: number };
  /** Independent evidence stats from Stage 11's computeMarketStats over evidence-grade listings. */
  evidence: { market: MarketStats; retailerCount: number; observationInputs: ObservationInput[] };
  cheapest: { listingId: string; retailerName: string; price: number } | null;
  /** Focus listing vs others. Positive = the focus is more expensive. Null when there is nothing to compare with. */
  focus: { vsCheapest: number | null; vsMedian: number | null; vsMedianPct: number | null; vsEvidenceMedian: number | null } | null;
  ownHistoricalLow: number | null;
}

function priceExclusion(view: RetailerListingView, now: Date): ListingExclusion | null {
  if (!view.isActive) return "inactive";
  if (!Number.isFinite(view.currentPrice) || view.currentPrice <= 0) return "no_price";
  if (view.lastSeenAt === null || now.getTime() - Date.parse(view.lastSeenAt) > MAX_LISTING_AGE_HOURS * HOUR_MS) return "stale";
  if (view.stock === "out_of_stock") return "out_of_stock";

  return null;
}

export function compareRetailers(listings: readonly RetailerListingView[], options: { now: Date; focusListingId?: string | null; ownHistoricalLow?: number | null }): CrossRetailerComparison {
  const { now } = options;
  const focusView = listings.find((view) => view.listingId === options.focusListingId) ?? null;
  const anchor = focusView ?? listings[0] ?? null;
  const groupOf = (view: RetailerListingView): string => retailerGroup(view.retailerId ?? `m:${view.merchantKey}`);
  const focusGroup = focusView ? groupOf(focusView) : null;

  // 1. classify every listing against the anchor with the identity classifier
  const classified: ClassifiedListing[] = listings.map((view) => {
    const identity = anchor === null ? "ANCHOR" : view.listingId === anchor.listingId ? "ANCHOR" : classifyCrossRetailerMatch({ title: anchor.title, brand: anchor.brand }, { title: view.title, brand: view.brand }).result;
    const base = priceExclusion(view, now);
    const identityBlock: ListingExclusion | null = identity === "NO_MATCH" || identity === "AMBIGUOUS" ? "identity_not_matched" : null;

    return { view, groupId: groupOf(view), identity, priceExclusion: base ?? identityBlock, evidenceExclusion: null };
  });

  // 2. one price per group for the comparison: the cheapest valid listing of each group
  const bestPerGroup = new Map<string, ClassifiedListing>();

  for (const entry of classified.filter((item) => item.priceExclusion === null).sort((a, b) => a.view.currentPrice - b.view.currentPrice || a.view.listingId.localeCompare(b.view.listingId))) {
    if (!bestPerGroup.has(entry.groupId)) bestPerGroup.set(entry.groupId, entry);
    else entry.priceExclusion = "duplicate_retailer";
  }

  const used = [...bestPerGroup.values()];
  const all = { ...stats(used.map((entry) => entry.view.currentPrice)), retailerGroups: used.length };

  // 3. independent evidence: stricter — exact-match identity, evidence-eligible retailer, a different group from the focus
  const evidenceBest = new Map<string, ClassifiedListing>();

  for (const entry of [...classified].sort((a, b) => a.view.currentPrice - b.view.currentPrice || a.view.listingId.localeCompare(b.view.listingId))) {
    // "duplicate_retailer" from step 2 only says a cheaper listing of the same group exists; it is not a quality problem.
    const blocking = entry.priceExclusion !== null && entry.priceExclusion !== "duplicate_retailer" ? entry.priceExclusion : null;
    const reason: ListingExclusion | null =
      blocking ??
      (entry.identity === "POSSIBLE_MATCH" ? "identity_possible_only" : !entry.view.evidenceEligible ? "not_evidence_eligible" : focusGroup !== null && entry.groupId === focusGroup ? "same_retailer_group" : evidenceBest.has(entry.groupId) ? "duplicate_retailer" : null);

    entry.evidenceExclusion = reason;

    if (reason === null) evidenceBest.set(entry.groupId, entry);
  }

  const observationInputs: ObservationInput[] = [...evidenceBest.values()].map((entry) => ({
    merchantName: entry.view.retailerName,
    // The GROUP id is the hostname Stage 11 counts distinct retailers by — Senheng + SenQ are one independent source.
    hostname: entry.groupId,
    sourceType: "ESTABLISHED_RETAILER",
    productTitle: entry.view.title,
    price: entry.view.currentPrice,
    url: entry.view.url ?? `https://${entry.groupId}.invalid/${entry.view.listingId}`,
    availability: entry.view.stock === "in_stock" ? "in_stock" : "unknown",
    identityConfidence: "HIGH",
    variantSafety: "exact_variant",
    observedAt: entry.view.lastSeenAt!,
    isOfficialRrp: false,
  }));
  const market = computeMarketStats(observationInputs, now);

  const cheapestEntry = used[0] ?? null;
  const cheapest = cheapestEntry ? { listingId: cheapestEntry.view.listingId, retailerName: cheapestEntry.view.retailerName, price: cheapestEntry.view.currentPrice } : null;
  const focusPrice = focusView && priceExclusion(focusView, now) === null ? focusView.currentPrice : null;

  return {
    productId: anchor?.productId ?? "",
    focusListingId: focusView?.listingId ?? null,
    listings: classified,
    all,
    evidence: { market, retailerCount: market.retailerCount, observationInputs },
    cheapest,
    focus:
      focusPrice === null
        ? null
        : {
            vsCheapest: cheapest ? r2(focusPrice - cheapest.price) : null,
            vsMedian: all.median !== null ? r2(focusPrice - all.median) : null,
            vsMedianPct: all.median ? Math.round(((focusPrice - all.median) / all.median) * 100) : null,
            vsEvidenceMedian: market.median !== null ? r2(focusPrice - market.median) : null,
          },
    ownHistoricalLow: options.ownHistoricalLow ?? null,
  };
}
