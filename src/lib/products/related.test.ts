import { describe, expect, it } from "vitest";

import { RELATED_PRODUCTS_LIMIT, selectRelatedProducts, shuffle } from "./related";
import type { ProductSearchResultItem } from "./types";

function item(overrides: Partial<ProductSearchResultItem> = {}): ProductSearchResultItem {
  return {
    productId: "product-1",
    productSlug: "product-1",
    productName: "Product 1",
    brand: null,
    imageUrls: [],
    categoryName: "Electronics",
    categorySlug: "electronics",
    lowestActiveListingPrice: 100,
    listingCount: 1,
    marketplaceCount: 1,
    activeDeal: null,
    ...overrides,
  };
}

/** A fixed, non-random sequence — makes shuffle's output deterministic for assertions that care about exact order, not just membership. */
function fixedRandom(...values: number[]): () => number {
  let i = 0;

  return () => values[i++ % values.length];
}

describe("shuffle", () => {
  it("never mutates its input array", () => {
    const input = [1, 2, 3, 4, 5];
    const original = [...input];

    shuffle(input);

    expect(input).toEqual(original);
  });

  it("returns every original element exactly once (a true permutation, nothing dropped or duplicated)", () => {
    const input = ["a", "b", "c", "d", "e"];
    const result = shuffle(input, fixedRandom(0.9, 0.1, 0.5, 0.0, 0.3));

    expect([...result].sort()).toEqual([...input].sort());
    expect(result).toHaveLength(input.length);
  });

  it("with random() always returning 0, produces a specific known permutation (sanity check on the algorithm itself)", () => {
    // Fisher-Yates with random()=0 always swaps i with index 0:
    //   [a,b,c,d] -> swap(3,0) -> [d,b,c,a] -> swap(2,0) -> [c,b,d,a] -> swap(1,0) -> [b,c,d,a]
    const result = shuffle(["a", "b", "c", "d"], () => 0);

    expect(result).toEqual(["b", "c", "d", "a"]);
  });
});

describe("selectRelatedProducts — category-first randomization (UX pass, section 4)", () => {
  it("K: excludes the current product itself from the same-category pool", () => {
    const sameCategory = [item({ productId: "self" }), item({ productId: "other-1" }), item({ productId: "other-2" })];

    const related = selectRelatedProducts(sameCategory, [], "self", "electronics");

    expect(related.map((r) => r.productId).sort()).toEqual(["other-1", "other-2"]);
  });

  it("K: excludes the current product from the fallback pool too", () => {
    const related = selectRelatedProducts(
      [],
      [item({ productId: "self", categorySlug: "gaming" }), item({ productId: "other-1", categorySlug: "gaming" })],
      "self",
      "electronics"
    );

    expect(related.map((r) => r.productId)).toEqual(["other-1"]);
  });

  it("J: prioritizes same-category candidates — a full same-category pool never reaches into the fallback pool", () => {
    const sameCategory = Array.from({ length: RELATED_PRODUCTS_LIMIT }, (_, i) =>
      item({ productId: `same-${i}`, categorySlug: "electronics" })
    );
    const fallback = Array.from({ length: 10 }, (_, i) => item({ productId: `other-${i}`, categorySlug: "gaming" }));

    const related = selectRelatedProducts(sameCategory, fallback, "self", "electronics");

    expect(related).toHaveLength(RELATED_PRODUCTS_LIMIT);
    expect(related.every((r) => r.productId.startsWith("same-"))).toBe(true);
  });

  it("L: same-category candidates come back in a genuinely SHUFFLED order, not the input order (7 candidates -> 4, order-independent proof via membership + a fixed-random reordering check)", () => {
    const sameCategory = Array.from({ length: 7 }, (_, i) => item({ productId: `p${i}`, categorySlug: "electronics" }));

    const related = selectRelatedProducts(sameCategory, [], "self", "electronics", 4, fixedRandom(0, 0.9, 0.2, 0.6, 0.1, 0.8));

    expect(related).toHaveLength(4);
    // Every selected id is a real candidate, not the naive first-4-in-order
    // slice (p0,p1,p2,p3) — proves selection went through shuffle, not a
    // plain .slice(0, limit) of the input.
    expect(related.map((r) => r.productId)).not.toEqual(["p0", "p1", "p2", "p3"]);
    for (const r of related) {
      expect(sameCategory.map((c) => c.productId)).toContain(r.productId);
    }
  });

  it("M: same category has exactly 2 candidates -> both selected, remaining 2 filled randomly from OTHER categories", () => {
    const sameCategory = [item({ productId: "same-1", categorySlug: "electronics" }), item({ productId: "same-2", categorySlug: "electronics" })];
    const fallback = Array.from({ length: 5 }, (_, i) => item({ productId: `other-${i}`, categorySlug: "gaming" }));

    const related = selectRelatedProducts(sameCategory, fallback, "self", "electronics");

    expect(related).toHaveLength(4);
    expect(related.filter((r) => r.productId.startsWith("same-")).map((r) => r.productId).sort()).toEqual(["same-1", "same-2"]);
    expect(related.filter((r) => r.productId.startsWith("other-"))).toHaveLength(2);
  });

  it("M: same category has 0 candidates -> all slots filled randomly from other categories", () => {
    const fallback = Array.from({ length: 10 }, (_, i) => item({ productId: `other-${i}`, categorySlug: "gaming" }));

    const related = selectRelatedProducts([], fallback, "self", "electronics");

    expect(related).toHaveLength(RELATED_PRODUCTS_LIMIT);
    expect(related.every((r) => r.categorySlug !== "electronics")).toBe(true);
  });

  it("the fallback pool NEVER includes a product from the current product's own category — genuinely other categories only", () => {
    const fallback = [
      item({ productId: "same-category-leftover", categorySlug: "electronics" }),
      item({ productId: "other-1", categorySlug: "gaming" }),
    ];

    const related = selectRelatedProducts([], fallback, "self", "electronics");

    expect(related.map((r) => r.productId)).not.toContain("same-category-leftover");
  });

  it("N: never duplicates a product across the same-category and fallback fill", () => {
    const shared = item({ productId: "shared", categorySlug: "electronics" });
    const sameCategory = [shared];
    // Same product id somehow also present in the fallback pool (shouldn't
    // happen in real data since fallback excludes the current category, but
    // the id-based dedupe must hold regardless).
    const fallback = [item({ productId: "shared", categorySlug: "electronics" }), item({ productId: "other-1", categorySlug: "gaming" })];

    const related = selectRelatedProducts(sameCategory, fallback, "self", "electronics");
    const ids = related.map((r) => r.productId);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it("when the current product has no category at all, the fallback pool is used unfiltered by category", () => {
    const fallback = Array.from({ length: 4 }, (_, i) => item({ productId: `p${i}`, categorySlug: "electronics" }));

    const related = selectRelatedProducts([], fallback, "self", null);

    expect(related).toHaveLength(4);
  });

  it("respects a custom limit", () => {
    const sameCategory = Array.from({ length: 10 }, (_, i) => item({ productId: `p${i}` }));

    expect(selectRelatedProducts(sameCategory, [], "self", "electronics", 2)).toHaveLength(2);
  });

  it("caps at RELATED_PRODUCTS_LIMIT by default", () => {
    const sameCategory = Array.from({ length: 10 }, (_, i) => item({ productId: `p${i}` }));

    expect(selectRelatedProducts(sameCategory, [], "self", "electronics")).toHaveLength(RELATED_PRODUCTS_LIMIT);
  });

  it("returns an empty array when there are no candidates anywhere", () => {
    expect(selectRelatedProducts([], [], "self", "electronics")).toEqual([]);
  });

  it("returns an empty array when the only same-category candidate is the product itself and the fallback pool is also empty", () => {
    expect(selectRelatedProducts([item({ productId: "self" })], [], "self", "electronics")).toEqual([]);
  });
});
