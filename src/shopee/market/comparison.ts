/**
 * Real-world (Malaysia retail) vs. seller-claimed discount metrics. Pure
 * arithmetic only — DeepSeek receives these ALREADY-COMPUTED numbers,
 * never raw prices to do this math itself (task: "DeepSeek does NOT
 * retrieve prices... does not calculate basic arithmetic").
 *
 * -----------------------------------------------------------------------------
 * Primary metric is now realDiscountPercent (task: "Malaysia retail
 * benchmark is now PRIMARY")
 * -----------------------------------------------------------------------------
 * `realSavings`/`realDiscountPercent` are computed against
 * `medianRetailPrice` — the credible, independent Malaysia retail median —
 * NEVER against Shopee's own seller-claimed "original price". Shopee's own
 * claim is kept only as `sellerClaimedDiscountPercent`, explicit marketing
 * CONTEXT, never the number that determines a strong deal.
 */

import type { MarketBenchmarkResult } from "./benchmark";

export interface ShopeeVsMarketComparison {
  /** vs the SELLER's own declared reference price (Shopee "Original Price"/Price Breakdown), when one was captured — a marketplace CLAIM, optional, see validate-price-breakdown.ts. Null when Shopee showed no reference price at all — this must never block the comparison below. */
  sellerClaimedDiscountPercent: number | null;
  /** medianRetailPrice - shopeePrice. Null when no retail median is available. */
  realSavings: number | null;
  /** realSavings / medianRetailPrice * 100. THE primary deal metric. Null when no retail median is available. */
  realDiscountPercent: number | null;
  /** vs the official Malaysia RRP, when independently available — labelled "vs Official RRP" wherever shown (task: "clearly label it... Do not call it typical market saving"), never conflated with realDiscountPercent. */
  vsRrpSavings: number | null;
  vsRrpDiscountPercent: number | null;
  /**
   * vs the LOWEST already-known credible Malaysian retail price — catches a
   * fake/inflated seller "discount" that isn't actually beating a price
   * Cheapskit's own evidence already knows about. Negative when the
   * Shopee price is actually HIGHER than the lowest credible price.
   */
  vsLowestRetailSavings: number | null;
  vsLowestRetailDiscountPercent: number | null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function percent(from: number, to: number): number {
  return from > 0 ? round2(((from - to) / from) * 100) : 0;
}

export interface ShopeeEvidenceForComparison {
  /** Shopee's own declared reference/"original" price, when one was captured. Optional — Shopee's Original Price is no longer required for a comparison to proceed (task: "Shopee seller Original Price is OPTIONAL information only"). */
  sellerOriginalPrice: number | null;
  /** The Shopee price actually being compared — the captured displayed price (see priceQualifier for whether it is conditional). */
  shopeePrice: number;
}

export function computeShopeeVsMarketComparison(shopee: ShopeeEvidenceForComparison, market: MarketBenchmarkResult): ShopeeVsMarketComparison {
  const { sellerOriginalPrice, shopeePrice } = shopee;

  return {
    sellerClaimedDiscountPercent: sellerOriginalPrice !== null ? percent(sellerOriginalPrice, shopeePrice) : null,
    realSavings: market.medianRetailPrice !== null ? round2(market.medianRetailPrice - shopeePrice) : null,
    realDiscountPercent: market.medianRetailPrice !== null ? percent(market.medianRetailPrice, shopeePrice) : null,
    vsRrpSavings: market.officialRrp !== null ? round2(market.officialRrp - shopeePrice) : null,
    vsRrpDiscountPercent: market.officialRrp !== null ? percent(market.officialRrp, shopeePrice) : null,
    vsLowestRetailSavings: market.lowestRetailPrice !== null ? round2(market.lowestRetailPrice - shopeePrice) : null,
    vsLowestRetailDiscountPercent: market.lowestRetailPrice !== null ? percent(market.lowestRetailPrice, shopeePrice) : null,
  };
}
