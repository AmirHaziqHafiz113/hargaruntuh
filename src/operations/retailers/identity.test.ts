import { describe, expect, it } from "vitest";

import { deriveRetailerDataSourceSlug, deriveRetailerSlug } from "./identity";
import { normalizeRootUrl } from "./url";

describe("deriveRetailerSlug", () => {
  it("derives a deterministic slug from a hostname", () => {
    expect(deriveRetailerSlug("www.harveynorman.com.my")).toBe("harveynorman-com-my");
  });

  it("strips only the leading www label", () => {
    expect(deriveRetailerSlug("shop.example.com")).toBe("shop-example-com");
  });

  it("is stable for the same hostname across calls", () => {
    const first = deriveRetailerSlug("www.example.com");
    const second = deriveRetailerSlug("www.example.com");

    expect(first).toBe(second);
  });

  it("maps equivalent submitted URLs to the same identity", () => {
    const bare = normalizeRootUrl("https://example.com");
    const slash = normalizeRootUrl("https://example.com/");
    const fragment = normalizeRootUrl("https://example.com/#sale");

    expect(bare.ok && slash.ok && fragment.ok).toBe(true);

    const slugs = [bare, slash, fragment].map((result) => (result.ok ? deriveRetailerSlug(result.value.hostname) : null));

    expect(new Set(slugs).size).toBe(1);
  });

  it("falls back to a safe default for a hostname that normalizes to nothing", () => {
    expect(deriveRetailerSlug("...")).toBe("retailer");
  });
});

describe("deriveRetailerDataSourceSlug", () => {
  it("derives a distinct, deterministic slug from the marketplace slug", () => {
    expect(deriveRetailerDataSourceSlug("harveynorman-com-my")).toBe("harveynorman-com-my-site");
  });

  it("never collides with the marketplace slug it is derived from", () => {
    const marketplaceSlug = deriveRetailerSlug("www.example.com");
    const dataSourceSlug = deriveRetailerDataSourceSlug(marketplaceSlug);

    expect(dataSourceSlug).not.toBe(marketplaceSlug);
  });
});
