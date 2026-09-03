import { describe, expect, it } from "vitest";

import { validateListing } from "./validation";
import type { NormalizedListing } from "./types";

describe("validateListing — production-shaped direct-retailer (web-crawl) listing", () => {
  it("accepts a real Senheng-shaped listing (production-diagnosis follow-up)", () => {
    const listing: NormalizedListing = {
      marketplaceSlug: "senheng",
      externalProductId: "https://www.senheng.com.my/product/10kg-washer-dryer-hd100-a357s8/",
      title: "10kg Heat Pump Dryer",
      externalMerchantId: "senheng",
      merchantName: "Senheng",
      currentPrice: 2599,
      currency: "MYR",
      productUrl: "https://www.senheng.com.my/product/10kg-washer-dryer-hd100-a357s8/",
      originalPrice: 4999,
      stockStatus: "in_stock",
    };

    const result = validateListing(listing);

    expect(result.ok).toBe(true);
  });

  it("(production-diagnosis follow-up — likely root cause) a relative or protocol-relative imageUrl fails the ENTIRE listing, not just the image field", () => {
    const base: NormalizedListing = {
      marketplaceSlug: "senheng",
      externalProductId: "https://www.senheng.com.my/product/10kg-washer-dryer-hd100-a357s8/",
      title: "10kg Heat Pump Dryer",
      externalMerchantId: "senheng",
      merchantName: "Senheng",
      currentPrice: 2599,
      currency: "MYR",
      productUrl: "https://www.senheng.com.my/product/10kg-washer-dryer-hd100-a357s8/",
      originalPrice: 4999,
    };

    const rootRelative = validateListing({ ...base, imageUrl: "/wp-content/uploads/2024/dryer.jpg" });
    const protocolRelative = validateListing({ ...base, imageUrl: "//cdn.senheng.com.my/img/dryer.jpg" });

    expect(rootRelative.ok).toBe(false);
    expect(protocolRelative.ok).toBe(false);
    if (!rootRelative.ok) {
      expect(rootRelative.issues).toContainEqual(expect.objectContaining({ field: "imageUrl", code: "invalid_url" }));
    }
  });
});
