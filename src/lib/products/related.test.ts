import { describe, expect, it } from "vitest";

import { RELATED_PRODUCTS_LIMIT, selectRelatedProducts } from "./related";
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

describe("selectRelatedProducts", () => {
  it("excludes the current product itself", () => {
    const candidates = [item({ productId: "self" }), item({ productId: "other-1" }), item({ productId: "other-2" })];

    const related = selectRelatedProducts(candidates, "self");

    expect(related.map((r) => r.productId)).toEqual(["other-1", "other-2"]);
  });

  it("caps at RELATED_PRODUCTS_LIMIT by default", () => {
    const candidates = Array.from({ length: 10 }, (_, i) => item({ productId: `product-${i}` }));

    const related = selectRelatedProducts(candidates, "self");

    expect(related).toHaveLength(RELATED_PRODUCTS_LIMIT);
  });

  it("respects a custom limit", () => {
    const candidates = Array.from({ length: 10 }, (_, i) => item({ productId: `product-${i}` }));

    expect(selectRelatedProducts(candidates, "self", 2)).toHaveLength(2);
  });

  it("preserves the caller's own ranking order", () => {
    const candidates = [item({ productId: "a" }), item({ productId: "b" }), item({ productId: "c" })];

    expect(selectRelatedProducts(candidates, "none").map((r) => r.productId)).toEqual(["a", "b", "c"]);
  });

  it("returns an empty array when there are no candidates", () => {
    expect(selectRelatedProducts([], "self")).toEqual([]);
  });

  it("returns an empty array when the only candidate is the product itself", () => {
    expect(selectRelatedProducts([item({ productId: "self" })], "self")).toEqual([]);
  });
});
