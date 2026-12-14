/**
 * Bridges Stage 14 retailer listings into Stage 11/12 language WITHOUT a second algorithm: evidence statistics come from
 * Stage 11's computeMarketStats (via pricing/compare.ts), and the marketing summary only exposes numbers the comparison
 * really computed. Nothing here persists anything or activates a deal.
 */

import type { MarketPriceObservation } from "@/shopee/market/types";

import type { CrossRetailerComparison } from "../pricing/compare";

export function toMarketObservations(comparison: CrossRetailerComparison): MarketPriceObservation[] {
  return comparison.evidence.observationInputs.map((input) => ({
    merchantName: input.merchantName,
    productTitle: input.productTitle,
    price: input.price,
    url: input.url,
    availability: input.availability,
    sourceType: input.sourceType,
    observedAt: input.observedAt,
    identityConfidence: input.identityConfidence,
  }));
}

export interface CrossRetailerClaim {
  /** True only when a statement is supported by real evidence. */
  allowed: boolean;
  reason: string;
  retailerCount: number;
  confidence: string;
  /** Median of the INDEPENDENT other retailers (Stage 11 market stats). */
  evidenceMedian: number | null;
  newestAgeHours: number | null;
  focusPrice: number | null;
  /** A statement built only from verified figures, or null. */
  statement: string | null;
}

const rm = (value: number): string => `RM${Number.isInteger(value) ? value : value.toFixed(2)}`;

/**
 * What Stage 12 may say about a focus listing against other retailers: needs >= 2 independent retailers, MEDIUM+ market
 * confidence, fresh data (<= 72h) and a focus price strictly below the evidence median. Otherwise `allowed` is false.
 */
export function crossRetailerClaim(comparison: CrossRetailerComparison, focus: { retailerName: string; price: number } | null): CrossRetailerClaim {
  const { market, retailerCount } = comparison.evidence;
  const newestAgeHours = market.newestAgeDays === null ? null : Math.round(market.newestAgeDays * 24);
  const base = { retailerCount, confidence: market.confidence, evidenceMedian: market.median, newestAgeHours, focusPrice: focus?.price ?? null };

  if (!focus) return { ...base, allowed: false, reason: "no focus listing", statement: null };
  if (retailerCount < 2) return { ...base, allowed: false, reason: "needs at least 2 independent retailers", statement: null };
  if (market.confidence !== "MEDIUM" && market.confidence !== "HIGH") return { ...base, allowed: false, reason: `evidence confidence ${market.confidence}`, statement: null };
  if (newestAgeHours === null || newestAgeHours > 72) return { ...base, allowed: false, reason: "evidence is not fresh", statement: null };
  if (market.median === null || focus.price >= market.median) return { ...base, allowed: false, reason: "the price is not below the independent median", statement: null };

  return { ...base, allowed: true, reason: "supported", statement: `${rm(focus.price)} at ${focus.retailerName}, compared with a ${rm(market.median)} median across ${retailerCount} other retailers` };
}
