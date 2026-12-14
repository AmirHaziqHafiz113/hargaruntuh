/**
 * Cheap, deterministic, in-memory candidate pre-filter for Apify Shopee rows.
 *
 * This only decides whether a row is worth sending into the existing
 * (more expensive) pipeline — it is NOT proof that a deal is genuine. The
 * seller's listed original price is the seller's own claim; real
 * verification (price history, AI verifier/judge, market benchmark) happens
 * downstream and only ever sees rows that pass here.
 */

import type { ShopeeCatalogItem } from "../../types";

export const MIN_LISTED_DISCOUNT_PERCENT = 25;
export const MIN_RATING = 4.5;

export type ApifyPreFilterReason =
  | "PASSED"
  | "INVALID_CURRENT_PRICE"
  | "NO_ORIGINAL_PRICE"
  | "ORIGINAL_NOT_ABOVE_CURRENT"
  | "DISCOUNT_BELOW_MINIMUM"
  | "RATING_BELOW_MINIMUM";

export interface ApifyPreFilterResult {
  pass: boolean;
  reason: ApifyPreFilterReason;
  /** Seller-listed discount, rounded to 2 decimals, when computable. */
  listedDiscountPercent: number | null;
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function evaluateApifyCandidatePreFilter(item: ShopeeCatalogItem): ApifyPreFilterResult {
  const current = item.currentPrice;
  const original = item.originalPrice;

  if (!isPositiveFinite(current)) {
    return { pass: false, reason: "INVALID_CURRENT_PRICE", listedDiscountPercent: null };
  }

  if (!isPositiveFinite(original)) {
    return { pass: false, reason: "NO_ORIGINAL_PRICE", listedDiscountPercent: null };
  }

  if (original <= current) {
    return { pass: false, reason: "ORIGINAL_NOT_ABOVE_CURRENT", listedDiscountPercent: null };
  }

  const listedDiscountPercent = Math.round(((original - current) / original) * 10000) / 100;

  if (listedDiscountPercent < MIN_LISTED_DISCOUNT_PERCENT) {
    return { pass: false, reason: "DISCOUNT_BELOW_MINIMUM", listedDiscountPercent };
  }

  if (item.rating !== undefined && item.rating < MIN_RATING) {
    return { pass: false, reason: "RATING_BELOW_MINIMUM", listedDiscountPercent };
  }

  return { pass: true, reason: "PASSED", listedDiscountPercent };
}
