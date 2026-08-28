import { describe, expect, it } from "vitest";

import { validateListing } from "../../validation";
import { mapShopeeItemToListing } from "./normalize";
import type { ShopeeCatalogItem } from "./types";

function baseItem(overrides: Partial<ShopeeCatalogItem> = {}): ShopeeCatalogItem {
  return {
    itemId: "998877",
    shopId: "112233",
    title: "Aureus Sonic Air Wireless Earbuds",
    shopName: "Aureus Audio Official Store",
    productUrl: "https://shopee.com.my/aureus-sonic-air-i.112233.998877",
    imageUrl: "https://cf.shopee.com.my/file/abc123",
    affiliateUrl: "https://s.shopee.com.my/aff-abc123",
    category: "Mobile Phones & Gadgets",
    currentPrice: 129.9,
    originalPrice: 249,
    rating: 4.7,
    reviewCount: 1284,
    soldCount: 5300,
    stockStatus: "in_stock",
    sourceTimestamp: "2026-08-27T00:00:00.000Z",
    ...overrides,
  };
}

describe("mapShopeeItemToListing — valid items", () => {
  it("maps a fully populated item to the generic listing shape", () => {
    const listing = mapShopeeItemToListing(baseItem());

    expect(listing).toEqual({
      marketplaceSlug: "shopee",
      externalProductId: "998877",
      externalVariantId: undefined,
      title: "Aureus Sonic Air Wireless Earbuds",
      externalMerchantId: "112233",
      merchantName: "Aureus Audio Official Store",
      categorySlug: "electronics",
      currentPrice: 129.9,
      originalPrice: 249,
      currency: "MYR",
      productUrl: "https://shopee.com.my/aureus-sonic-air-i.112233.998877",
      affiliateUrl: "https://s.shopee.com.my/aff-abc123",
      imageUrl: "https://cf.shopee.com.my/file/abc123",
      stockStatus: "in_stock",
      rating: 4.7,
      reviewCount: 1284,
    });
  });

  it("passes end-to-end validation — the generic engine accepts it as-is", () => {
    const result = validateListing(mapShopeeItemToListing(baseItem()));

    expect(result.ok).toBe(true);
  });

  it("always sets currency to MYR regardless of what the item carries", () => {
    expect(mapShopeeItemToListing(baseItem()).currency).toBe("MYR");
  });

  it("preserves an explicit variant (modelId) when the item has one, unchanged — trimming/normalizing it is validateListing's job, not this adapter's", () => {
    const listing = mapShopeeItemToListing(baseItem({ modelId: "model-red" }));

    expect(listing.externalVariantId).toBe("model-red");
  });
});

describe("mapShopeeItemToListing — stable external identity", () => {
  it("stringifies a numeric itemId/shopId consistently", () => {
    const listing = mapShopeeItemToListing(
      baseItem({ itemId: 998877 as unknown as string, shopId: 112233 as unknown as string })
    );

    expect(listing.externalProductId).toBe("998877");
    expect(listing.externalMerchantId).toBe("112233");
  });

  it("produces the same identity for the same item across repeated calls", () => {
    const item = baseItem();

    const first = mapShopeeItemToListing(item);
    const second = mapShopeeItemToListing(item);

    expect(first.externalProductId).toBe(second.externalProductId);
    expect(first.externalMerchantId).toBe(second.externalMerchantId);
  });

  it("trims whitespace around ids", () => {
    const listing = mapShopeeItemToListing(baseItem({ itemId: "  998877  ", shopId: "  112233  " }));

    expect(listing.externalProductId).toBe("998877");
    expect(listing.externalMerchantId).toBe("112233");
  });

  it("throws when itemId is missing/blank — this item has no stable identity", () => {
    expect(() => mapShopeeItemToListing(baseItem({ itemId: "" }))).toThrow();
  });

  it("throws when shopId is missing/blank", () => {
    expect(() => mapShopeeItemToListing(baseItem({ shopId: "   " }))).toThrow();
  });
});

describe("mapShopeeItemToListing — missing optional fields", () => {
  it("omits rating and reviewCount when the item has none", () => {
    const listing = mapShopeeItemToListing(baseItem({ rating: undefined, reviewCount: undefined }));

    expect(listing.rating).toBeUndefined();
    expect(listing.reviewCount).toBeUndefined();
    expect(validateListing(listing).ok).toBe(true);
  });

  it("omits originalPrice, affiliateUrl and imageUrl when absent", () => {
    const listing = mapShopeeItemToListing(
      baseItem({ originalPrice: undefined, affiliateUrl: undefined, imageUrl: undefined })
    );

    expect(listing.originalPrice).toBeUndefined();
    expect(listing.affiliateUrl).toBeUndefined();
    expect(listing.imageUrl).toBeUndefined();
    expect(validateListing(listing).ok).toBe(true);
  });

  it("still normalizes an item with no category at all", () => {
    const listing = mapShopeeItemToListing(baseItem({ category: undefined }));

    expect(listing.categorySlug).toBeUndefined();
    expect(validateListing(listing).ok).toBe(true);
  });
});

describe("mapShopeeItemToListing — unavailable products", () => {
  it("preserves an out-of-stock signal unchanged", () => {
    const listing = mapShopeeItemToListing(baseItem({ stockStatus: "out_of_stock" }));

    expect(listing.stockStatus).toBe("out_of_stock");
  });

  it("omits stockStatus when the item doesn't report one", () => {
    const listing = mapShopeeItemToListing(baseItem({ stockStatus: undefined }));

    expect(listing.stockStatus).toBeUndefined();
  });
});

describe("mapShopeeItemToListing — decimal/currency and malformed prices", () => {
  it("parses an RM-formatted, comma-separated currentPrice string", () => {
    const listing = mapShopeeItemToListing(baseItem({ currentPrice: "RM 1,299.00" }));

    expect(listing.currentPrice).toBe(1299);
  });

  it("a malformed currentPrice string passes through as an unparseable number and fails engine validation, rather than being silently dropped or crashing", () => {
    const listing = mapShopeeItemToListing(baseItem({ currentPrice: "call for price" }));

    expect(Number.isNaN(listing.currentPrice)).toBe(true);

    const result = validateListing(listing);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((issue) => issue.field === "currentPrice")).toBe(true);
    }
  });

  it("a malformed originalPrice string similarly surfaces as a validation issue, not a silent drop", () => {
    const listing = mapShopeeItemToListing(baseItem({ originalPrice: "n/a" }));

    expect(Number.isNaN(listing.originalPrice)).toBe(true);

    const result = validateListing(listing);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((issue) => issue.field === "originalPrice")).toBe(true);
    }
  });
});

describe("mapShopeeItemToListing — URLs", () => {
  it("constructs a canonical Shopee product URL when the item has none", () => {
    const listing = mapShopeeItemToListing(baseItem({ productUrl: undefined }));

    expect(listing.productUrl).toBe(
      "https://shopee.com.my/aureus-sonic-air-wireless-earbuds-i.112233.998877"
    );
    expect(validateListing(listing).ok).toBe(true);
  });

  it("uses the item's own productUrl when it already has one", () => {
    const listing = mapShopeeItemToListing(
      baseItem({ productUrl: "https://shopee.com.my/custom-link-i.112233.998877" })
    );

    expect(listing.productUrl).toBe("https://shopee.com.my/custom-link-i.112233.998877");
  });

  it("passes a malformed imageUrl through unchanged rather than crashing — engine validation rejects it", () => {
    const listing = mapShopeeItemToListing(baseItem({ imageUrl: "not-a-url" }));

    expect(listing.imageUrl).toBe("not-a-url");

    const result = validateListing(listing);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((issue) => issue.field === "imageUrl" && issue.code === "invalid_url")).toBe(true);
    }
  });

  it("preserves the affiliate URL exactly as given", () => {
    const listing = mapShopeeItemToListing(baseItem({ affiliateUrl: "https://s.shopee.com.my/aff-xyz" }));

    expect(listing.affiliateUrl).toBe("https://s.shopee.com.my/aff-xyz");
  });
});
