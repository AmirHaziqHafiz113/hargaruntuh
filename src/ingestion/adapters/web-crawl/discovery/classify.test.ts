import { describe, expect, it } from "vitest";

import { classifyPageUrl } from "./classify";

describe("classifyPageUrl", () => {
  it("classifies a product path", () => {
    const result = classifyPageUrl("/product/wireless-mouse");

    expect(result.pageType).toBe("product");
    expect(result.confidence).toBeGreaterThan(0.5);
  });

  it("classifies a /p/ short product path", () => {
    expect(classifyPageUrl("/p/12345").pageType).toBe("product");
  });

  it("classifies a category path", () => {
    const result = classifyPageUrl("/category/electronics");

    expect(result.pageType).toBe("category");
    expect(result.confidence).toBeGreaterThan(0.5);
  });

  it("classifies a collections path as category", () => {
    expect(classifyPageUrl("/collections/summer").pageType).toBe("category");
  });

  it("classifies a sale path", () => {
    const result = classifyPageUrl("/clearance/electronics");

    expect(result.pageType).toBe("sale");
    expect(result.confidence).toBeGreaterThan(0.5);
  });

  it("prefers sale over category for an overlapping path", () => {
    expect(classifyPageUrl("/collections/clearance").pageType).toBe("sale");
  });

  it("prefers an explicit product segment over a sale word appearing later in the slug", () => {
    expect(classifyPageUrl("/product/mega-sale-tv").pageType).toBe("product");
  });

  it("classifies a sitemap URL", () => {
    expect(classifyPageUrl("/sitemap.xml").pageType).toBe("sitemap");
    expect(classifyPageUrl("/sitemap_index.xml").pageType).toBe("sitemap");
  });

  it("returns unknown for a path with no product/sale/category/negative signal at all", () => {
    const result = classifyPageUrl("/inverter-vs-non-inverter-refrigerator/");

    expect(result.pageType).toBe("unknown");
    expect(result.confidence).toBe(0);
  });

  it("returns unknown for the bare root path", () => {
    expect(classifyPageUrl("/").pageType).toBe("unknown");
  });

  it("never returns a confidence of 1 — no URL-only guess is ever claimed as certain", () => {
    for (const path of ["/product/x", "/category/x", "/sale/x", "/sitemap.xml", "/random", "/about/"]) {
      expect(classifyPageUrl(path).confidence).toBeLessThan(1);
    }
  });

  it("never classifies weak/ordinary descriptive slugs as product just because they end in a long word", () => {
    // This is the exact false-positive class a real Senheng Malaysia test
    // exposed: a removed heuristic used to treat any trailing hyphenated
    // 6+ letter word as SKU-like "product" evidence.
    for (const path of ["/tips-jimat-elektrik/", "/plusone-extra-warranty/", "/samsung-health/", "/items/blue-widget-abc123xy"]) {
      expect(classifyPageUrl(path).pageType).not.toBe("product");
    }
  });
});

describe("classifyPageUrl — negative route signals", () => {
  const negativeCases: Array<[string, string]> = [
    ["/blog/", "blog"],
    ["/tips-jimat-elektrik/", "tips"],
    ["/best-tv-size-for-every-living-room-a-complete-buying-guide/", "guide"],
    ["/plusone-extra-warranty/", "warranty"],
    ["/privacy/", "privacy"],
    ["/terms-of-use/", "terms"],
    ["/manage-profile/", "manage-profile"],
    ["/contact-us/", "contact"],
    ["/v-care-extended-warranty/", "warranty"],
    ["/ez-credit-terms-and-conditions/", "terms"],
  ];

  it.each(negativeCases)("classifies %s as 'other', never 'product'/'category'/'sale'", (path) => {
    const result = classifyPageUrl(path);

    expect(result.pageType).toBe("other");
    expect(result.confidence).toBeGreaterThan(0);
    expect(result.confidence).toBeLessThan(1);
  });

  it("never classifies a negative-signal path as product even when it also weakly resembles one", () => {
    expect(classifyPageUrl("/inverter-vs-non-inverter-refrigerator/").pageType).not.toBe("product");
  });
});

describe("classifyPageUrl — sale/promo detection", () => {
  const saleCases = ["/hot-deals/", "/special-deals/", "/clearance/", "/offers/", "/sale/", "/deals/", "/promo/", "/promotions/"];

  it.each(saleCases)("classifies %s as sale", (path) => {
    const result = classifyPageUrl(path);

    expect(result.pageType).toBe("sale");
    expect(result.confidence).toBeGreaterThan(0.5);
  });

  it("does not classify a page merely mentioning a brand as sale or product", () => {
    const result = classifyPageUrl("/samsung-health/");

    expect(result.pageType).not.toBe("product");
    expect(result.pageType).not.toBe("sale");
  });
});

describe("classifyPageUrl — strong product paths only", () => {
  const productCases = ["/product/samsung-tv-qa65/", "/products/lg-fridge-123/", "/p/ABC123"];

  it.each(productCases)("classifies %s as product", (path) => {
    const result = classifyPageUrl(path);

    expect(result.pageType).toBe("product");
    expect(result.confidence).toBeGreaterThanOrEqual(0.5);
  });
});
