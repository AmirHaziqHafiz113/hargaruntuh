import { describe, expect, it } from "vitest";

import { isMarketplacePlatformSlug, realMarketplaces } from "./marketplaces";

describe("isMarketplacePlatformSlug (cleanup task section 6: marketplace-vs-retailer classification)", () => {
  it("I: a real configured marketplace slug is a marketplace", () => {
    expect(isMarketplacePlatformSlug("shopee")).toBe(true);
    expect(isMarketplacePlatformSlug("lazada")).toBe(true);
    expect(isMarketplacePlatformSlug("tiktok-shop")).toBe(true);
    expect(isMarketplacePlatformSlug("zalora")).toBe(true);
  });

  it("J: an ordinary retailer's own dynamically-derived slug is NOT a marketplace", () => {
    expect(isMarketplacePlatformSlug("senheng")).toBe(false);
  });

  it("K: an official-store-style retailer slug is NOT a marketplace", () => {
    expect(isMarketplacePlatformSlug("onking")).toBe(false);
  });

  it("the display-only fallback bucket 'other' is never itself a marketplace", () => {
    expect(isMarketplacePlatformSlug("other")).toBe(false);
  });

  it("an arbitrary/unknown slug is never a marketplace — never classifies from title text or a guess", () => {
    expect(isMarketplacePlatformSlug("some-random-retailer-site")).toBe(false);
    expect(isMarketplacePlatformSlug("")).toBe(false);
  });

  it("stays in sync with realMarketplaces — every configured real marketplace is classified true", () => {
    for (const marketplace of realMarketplaces) {
      expect(isMarketplacePlatformSlug(marketplace.id)).toBe(true);
    }
  });
});
