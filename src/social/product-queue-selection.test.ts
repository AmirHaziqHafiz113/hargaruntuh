import { describe, expect, it } from "vitest";

import { selectDealsForUniqueProductSocialQueue, type ProductQueueCandidate } from "./product-queue-selection";

function candidate(overrides: Partial<ProductQueueCandidate> = {}): ProductQueueCandidate {
  return {
    dealId: "deal-1",
    productId: "product-1",
    score: 80,
    discountPercent: 20,
    savingsAmount: 50,
    currentPrice: 100,
    ...overrides,
  };
}

describe("selectDealsForUniqueProductSocialQueue", () => {
  it("A: 10 deals from 10 distinct product ids -> all 10 selected, 0 skipped", () => {
    const candidates = Array.from({ length: 10 }, (_, i) => candidate({ dealId: `deal-${i}`, productId: `product-${i}`, score: 100 - i }));

    const result = selectDealsForUniqueProductSocialQueue(candidates, new Set(), 10);

    expect(result.selected).toHaveLength(10);
    expect(new Set(result.selected.map((c) => c.productId)).size).toBe(10);
    expect(result.skippedForDuplicateProduct).toBe(0);
  });

  it("B: 10 deals but only 6 unique product ids -> at most 6 selected, the rest skipped as duplicate-product, never repeating a product to reach 10", () => {
    const candidates = Array.from({ length: 10 }, (_, i) =>
      candidate({ dealId: `deal-${i}`, productId: `product-${i % 6}`, score: 100 - i })
    );

    const result = selectDealsForUniqueProductSocialQueue(candidates, new Set(), 10);

    expect(result.selected).toHaveLength(6);
    expect(new Set(result.selected.map((c) => c.productId)).size).toBe(6);
    expect(result.skippedForDuplicateProduct).toBe(4);
  });

  it("C: two listings/deals on the SAME product -> only one is selected (the higher-ranked one)", () => {
    const candidates = [
      candidate({ dealId: "deal-A-listing-1", productId: "product-A", score: 90 }),
      candidate({ dealId: "deal-A-listing-2", productId: "product-A", score: 70 }),
      candidate({ dealId: "deal-B-listing-1", productId: "product-B", score: 80 }),
    ];

    const result = selectDealsForUniqueProductSocialQueue(candidates, new Set(), 10);

    expect(result.selected).toHaveLength(2);
    expect(result.selected.map((c) => c.productId).sort()).toEqual(["product-A", "product-B"]);
    // The stronger of product A's two deals wins, never the weaker one.
    expect(result.selected.find((c) => c.productId === "product-A")?.dealId).toBe("deal-A-listing-1");
    expect(result.skippedForDuplicateProduct).toBe(1);
  });

  it("D: a product already blocked by existing social history is skipped even on its first/only candidate", () => {
    const candidates = [candidate({ dealId: "deal-1", productId: "product-blocked", score: 99 })];

    const result = selectDealsForUniqueProductSocialQueue(candidates, new Set(["product-blocked"]), 5);

    expect(result.selected).toHaveLength(0);
    expect(result.skippedForDuplicateProduct).toBe(1);
  });

  it("H: every selected candidate has a unique productId, regardless of batch size or duplication in the input", () => {
    const candidates = [
      candidate({ dealId: "d1", productId: "p1", score: 95 }),
      candidate({ dealId: "d2", productId: "p1", score: 94 }),
      candidate({ dealId: "d3", productId: "p2", score: 93 }),
      candidate({ dealId: "d4", productId: "p2", score: 92 }),
      candidate({ dealId: "d5", productId: "p3", score: 91 }),
    ];

    const result = selectDealsForUniqueProductSocialQueue(candidates, new Set(), 100);
    const productIds = result.selected.map((c) => c.productId);

    expect(productIds).toEqual([...new Set(productIds)]);
  });

  it("never selects more than requestedCount, even with abundant unique products available", () => {
    const candidates = Array.from({ length: 20 }, (_, i) => candidate({ dealId: `deal-${i}`, productId: `product-${i}`, score: 100 - i }));

    const result = selectDealsForUniqueProductSocialQueue(candidates, new Set(), 5);

    expect(result.selected).toHaveLength(5);
  });

  it("requestedCount of 0 or negative selects nothing", () => {
    const candidates = [candidate()];

    expect(selectDealsForUniqueProductSocialQueue(candidates, new Set(), 0).selected).toHaveLength(0);
    expect(selectDealsForUniqueProductSocialQueue(candidates, new Set(), -3).selected).toHaveLength(0);
  });

  it("selects strictly in rank order (score desc, then savings desc) among distinct products", () => {
    const candidates = [
      candidate({ dealId: "low", productId: "p-low", score: 50, savingsAmount: 10 }),
      candidate({ dealId: "high", productId: "p-high", score: 95, savingsAmount: 5 }),
      candidate({ dealId: "mid", productId: "p-mid", score: 80, savingsAmount: 100 }),
    ];

    const result = selectDealsForUniqueProductSocialQueue(candidates, new Set(), 3);

    expect(result.selected.map((c) => c.productId)).toEqual(["p-high", "p-mid", "p-low"]);
  });
});
