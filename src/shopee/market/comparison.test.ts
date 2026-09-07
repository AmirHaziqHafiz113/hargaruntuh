import { describe, expect, it } from "vitest";

import { computeMarketBenchmark } from "./benchmark";
import { computeShopeeVsMarketComparison } from "./comparison";
import type { MarketPriceObservation } from "./types";

function observation(price: number): MarketPriceObservation {
  return {
    merchantName: "Retailer",
    productTitle: null,
    url: "https://example.my/product",
    price,
    availability: "in_stock",
    sourceType: "MARKETPLACE",
    observedAt: "2026-01-01T00:00:00.000Z",
    identityConfidence: "HIGH",
  };
}

describe("computeShopeeVsMarketComparison", () => {
  // C/D. Seller claimed discount does not drive the primary real-discount metric.
  it("C/D: a huge seller-claimed discount that barely beats the typical Malaysian price shows a SMALL real saving", () => {
    const market = computeMarketBenchmark([observation(259), observation(259), observation(259)]);

    const result = computeShopeeVsMarketComparison({ sellerOriginalPrice: 999, shopeePrice: 249 }, market);

    expect(result.sellerClaimedDiscountPercent).toBeCloseTo(75.08, 1);
    expect(result.realDiscountPercent).toBeCloseTo(3.86, 1);
    expect(result.realDiscountPercent).toBeLessThan(10);
  });

  // E. Genuinely strong Shopee price also beats the typical Malaysian price by a large margin.
  it("E: a genuinely strong Shopee price beats the typical Malaysian price by a large margin", () => {
    const market = computeMarketBenchmark([observation(259), observation(259), observation(259)]);

    const result = computeShopeeVsMarketComparison({ sellerOriginalPrice: 649, shopeePrice: 88.91 }, market);

    expect(result.sellerClaimedDiscountPercent).toBeCloseTo(86.3, 1);
    expect(result.realDiscountPercent).toBeCloseTo(65.67, 1);
    expect(result.realDiscountPercent).toBeGreaterThan(60);
  });

  it("reports null real/vs-market metrics when the benchmark has insufficient evidence", () => {
    const market = computeMarketBenchmark([]);

    const result = computeShopeeVsMarketComparison({ sellerOriginalPrice: 649, shopeePrice: 92.91 }, market);

    expect(result).toMatchObject({
      realSavings: null,
      realDiscountPercent: null,
      vsRrpSavings: null,
      vsRrpDiscountPercent: null,
      vsLowestRetailSavings: null,
      vsLowestRetailDiscountPercent: null,
    });
    // The seller-claimed figure is still computable from Shopee's own evidence alone.
    expect(result.sellerClaimedDiscountPercent).toBeCloseTo(85.68, 1);
  });

  it("sellerClaimedDiscountPercent is null when Shopee showed no reference price at all — never blocks the rest of the comparison", () => {
    const market = computeMarketBenchmark([observation(259), observation(259), observation(259)]);

    const result = computeShopeeVsMarketComparison({ sellerOriginalPrice: null, shopeePrice: 92.91 }, market);

    expect(result.sellerClaimedDiscountPercent).toBeNull();
    expect(result.realDiscountPercent).not.toBeNull();
  });

  it("reports a negative vsLowestRetailDiscountPercent when Shopee's price does not even beat the cheapest known source", () => {
    const market = computeMarketBenchmark([observation(50), observation(55), observation(52)]);

    const result = computeShopeeVsMarketComparison({ sellerOriginalPrice: 649, shopeePrice: 92.91 }, market);

    expect(result.vsLowestRetailDiscountPercent).toBeLessThan(0);
  });

  it("includes vsRrpDiscountPercent when an official RRP is available", () => {
    const market = computeMarketBenchmark([{ ...observation(399), sourceType: "OFFICIAL_MY_RRP" }, observation(299), observation(309)]);

    const result = computeShopeeVsMarketComparison({ sellerOriginalPrice: 649, shopeePrice: 92.91 }, market);

    expect(result.vsRrpDiscountPercent).toBeCloseTo(76.71, 1);
  });
});
