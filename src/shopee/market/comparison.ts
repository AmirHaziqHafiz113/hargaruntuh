/**
 * Seller-claimed vs. real-market discount metrics (task Part B section 13).
 * Pure arithmetic only — DeepSeek receives these ALREADY-COMPUTED numbers,
 * never raw prices to do this math itself.
 */

import type { MarketBenchmarkResult } from "./benchmark";

export interface ShopeeVsMarketComparison {
  /** vs the SELLER's own declared reference price (Shopee "Original Price") — a marketplace CLAIM, see validate-price-breakdown.ts. */
  sellerClaimedDiscountPercent: number;
  /** medianMarketPrice - baseProductPrice. Null when no market median is available. */
  marketSavingsAmount: number | null;
  marketSavingsPercent: number | null;
  /** vs the official Malaysia RRP, when independently available. */
  officialRrpSavingsPercent: number | null;
  /**
   * vs the lowest ALREADY-KNOWN credible Malaysian price — catches a fake/
   * inflated seller "discount" that isn't actually beating a price
   * Cheapskit (or its evidence) already knows about. Negative when the
   * Shopee price is actually HIGHER than the lowest credible price.
   */
  vsLowestCredibleSavingsPercent: number | null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function percent(from: number, to: number): number {
  return from > 0 ? round2(((from - to) / from) * 100) : 0;
}

export interface ShopeeEvidenceForComparison {
  sellerOriginalPrice: number;
  baseProductPrice: number;
}

export function computeShopeeVsMarketComparison(
  shopee: ShopeeEvidenceForComparison,
  market: MarketBenchmarkResult
): ShopeeVsMarketComparison {
  const { sellerOriginalPrice, baseProductPrice } = shopee;

  return {
    sellerClaimedDiscountPercent: percent(sellerOriginalPrice, baseProductPrice),
    marketSavingsAmount: market.medianMarketPrice !== null ? round2(market.medianMarketPrice - baseProductPrice) : null,
    marketSavingsPercent: market.medianMarketPrice !== null ? percent(market.medianMarketPrice, baseProductPrice) : null,
    officialRrpSavingsPercent: market.officialRrp !== null ? percent(market.officialRrp, baseProductPrice) : null,
    vsLowestCredibleSavingsPercent: market.lowestCrediblePrice !== null ? percent(market.lowestCrediblePrice, baseProductPrice) : null,
  };
}
