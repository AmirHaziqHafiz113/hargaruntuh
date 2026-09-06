import { describe, expect, it } from "vitest";

import { computeMarketBenchmark } from "./benchmark";
import { computeShopeeVsMarketComparison } from "./comparison";
import type { MarketPriceObservation } from "./types";

function observation(price: number): MarketPriceObservation {
  return {
    merchant: "Retailer",
    url: "https://example.my/product",
    price,
    referencePrice: null,
    availability: "in_stock",
    sourceType: "MARKETPLACE_CURRENT_PRICE",
    capturedAt: "2026-01-01T00:00:00.000Z",
    identityConfidence: "HIGH",
  };
}

describe("computeShopeeVsMarketComparison", () => {
  // K. Seller 649->299, market median ~309 -> small real-market saving.
  it("K: a huge seller-claimed discount that barely beats the typical Malaysian price shows a SMALL real market saving", () => {
    const market = computeMarketBenchmark([observation(309), observation(309), observation(309)]);

    const result = computeShopeeVsMarketComparison({ sellerOriginalPrice: 999, baseProductPrice: 299 }, market);

    expect(result.sellerClaimedDiscountPercent).toBeCloseTo(70.07, 1);
    expect(result.marketSavingsPercent).toBeCloseTo(3.24, 1);
    expect(result.marketSavingsPercent).toBeLessThan(10);
  });

  // L. Seller 649->92.91, market median 299 -> extremely strong real saving.
  it("L: a genuinely strong Shopee discount ALSO beats the typical Malaysian price by a large margin", () => {
    const market = computeMarketBenchmark([observation(299), observation(299), observation(299)]);

    const result = computeShopeeVsMarketComparison({ sellerOriginalPrice: 649, baseProductPrice: 92.91 }, market);

    expect(result.sellerClaimedDiscountPercent).toBeCloseTo(85.68, 1);
    expect(result.marketSavingsPercent).toBeCloseTo(68.93, 1);
    expect(result.marketSavingsPercent).toBeGreaterThan(60);
  });

  it("reports null market metrics when the benchmark has insufficient evidence", () => {
    const market = computeMarketBenchmark([]);

    const result = computeShopeeVsMarketComparison({ sellerOriginalPrice: 649, baseProductPrice: 92.91 }, market);

    expect(result).toMatchObject({
      marketSavingsAmount: null,
      marketSavingsPercent: null,
      officialRrpSavingsPercent: null,
      vsLowestCredibleSavingsPercent: null,
    });
    // The seller-claimed figure is still computable from Shopee's own evidence alone.
    expect(result.sellerClaimedDiscountPercent).toBeCloseTo(85.68, 1);
  });

  it("reports a negative vsLowestCredibleSavingsPercent when Shopee's price does not even beat the cheapest known source", () => {
    const market = computeMarketBenchmark([observation(50), observation(55), observation(52)]);

    const result = computeShopeeVsMarketComparison({ sellerOriginalPrice: 649, baseProductPrice: 92.91 }, market);

    expect(result.vsLowestCredibleSavingsPercent).toBeLessThan(0);
  });

  it("includes officialRrpSavingsPercent when an official RRP is available", () => {
    const market = computeMarketBenchmark([
      { ...observation(399), sourceType: "OFFICIAL_MY_RRP" },
      observation(299),
      observation(309),
    ]);

    const result = computeShopeeVsMarketComparison({ sellerOriginalPrice: 649, baseProductPrice: 92.91 }, market);

    expect(result.officialRrpSavingsPercent).toBeCloseTo(76.71, 1);
  });
});
