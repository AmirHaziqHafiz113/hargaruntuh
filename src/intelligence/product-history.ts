/**
 * Product-level price history, built separately from listing-level history. Several listings can belong to one
 * canonical product (different merchants/marketplaces), but a canonical grouping is NOT permission to merge their
 * prices: a sibling joins the series only when its title is a safe variant match for the reference listing
 * (exact_variant / likely_same_variant). Ambiguous, unknown or mismatched siblings are excluded and reported — never
 * merged to gain evidence coverage. The series is the cheapest included price per calendar day.
 */

import { computeHistoryStats } from "./history";
import type { HistoryQuality, HistoryStats, PricePoint, VariantVerdict } from "./types";
import { compareVariants } from "./variant";

export interface SiblingInput {
  listingId: string;
  title: string;
  points: readonly PricePoint[];
}

export interface ProductHistoryResult {
  stats: HistoryStats | null;
  includedListingIds: string[];
  excluded: Array<{ listingId: string; verdict: VariantVerdict }>;
}

export function buildProductHistory(
  referenceListingId: string,
  referenceTitle: string,
  siblings: readonly SiblingInput[],
  currentPrice: number,
  now: Date
): ProductHistoryResult {
  const included: SiblingInput[] = [];
  const excluded: ProductHistoryResult["excluded"] = [];

  for (const sibling of siblings) {
    if (sibling.listingId === referenceListingId) {
      included.push(sibling);
      continue;
    }

    // Same canonical product = the existing resolver already decided identity; variant safety is still ours to check.
    const verdict = compareVariants(referenceTitle, sibling.title, "HIGH");

    if (verdict === "exact_variant" || verdict === "likely_same_variant") {
      included.push(sibling);
    } else {
      excluded.push({ listingId: sibling.listingId, verdict });
    }
  }

  if (included.length < 2) {
    // Nothing to add over the listing's own history.
    return { stats: null, includedListingIds: included.map((item) => item.listingId), excluded };
  }

  const cheapestPerDay = new Map<string, PricePoint>();

  for (const point of included.flatMap((item) => item.points)) {
    const day = point.observedAt.slice(0, 10);
    const existing = cheapestPerDay.get(day);

    if (!existing || point.price < existing.price) {
      cheapestPerDay.set(day, point);
    }
  }

  return { stats: computeHistoryStats([...cheapestPerDay.values()], currentPrice, now), includedListingIds: included.map((item) => item.listingId), excluded };
}

const RANK: Record<HistoryQuality, number> = { insufficient: 0, stale: 1, limited: 2, meaningful: 3 };

/** Picks the better-quality history; ties go to the listing-level series (the more direct evidence). */
export function chooseBestHistory(listing: HistoryStats | null, product: HistoryStats | null): { stats: HistoryStats | null; scope: "listing" | "product" | "none" } {
  if (!listing && !product) return { stats: null, scope: "none" };
  if (!product) return { stats: listing, scope: "listing" };
  if (!listing) return { stats: product, scope: "product" };

  return RANK[product.quality] > RANK[listing.quality] ? { stats: product, scope: "product" } : { stats: listing, scope: "listing" };
}
