import { describe, expect, it, vi } from "vitest";

// The product portion of the sitemap hits Supabase (public-product.ts) —
// mocked out entirely so this test never touches a database and stays
// focused on the marketplace-entry question this file exists to answer.
// Nothing here needs real product data.
vi.mock("@/lib/products/public-product", () => ({
  getPublicProductSitemapEntries: vi.fn(async () => []),
}));

import sitemap from "./sitemap";

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

describe("sitemap — marketplace entries use the public slug, never a database UUID", () => {
  it('marketplace slug "shopee" produces exactly https://cheapskit.com/marketplace/shopee', async () => {
    const entries = await sitemap();

    expect(entries.map((entry) => entry.url)).toContain("https://cheapskit.com/marketplace/shopee");
  });

  it("no marketplace URL contains a UUID", async () => {
    const entries = await sitemap();
    const marketplaceUrls = entries.map((entry) => entry.url).filter((url) => url.includes("/marketplace/"));

    expect(marketplaceUrls.length).toBeGreaterThan(0);

    for (const url of marketplaceUrls) {
      expect(UUID_PATTERN.test(url)).toBe(false);
    }
  });

  it("every marketplace URL matches the exact /marketplace/{slug} shape /marketplace/[slug] expects", async () => {
    const entries = await sitemap();
    const marketplaceUrls = entries.map((entry) => entry.url).filter((url) => url.includes("/marketplace/"));

    for (const url of marketplaceUrls) {
      expect(url).toMatch(/^https:\/\/cheapskit\.com\/marketplace\/[a-z0-9-]+$/);
    }
  });

  it("includes every real, public marketplace and nothing else", async () => {
    const entries = await sitemap();
    const marketplaceUrls = entries.map((entry) => entry.url).filter((url) => url.includes("/marketplace/")).sort();

    expect(marketplaceUrls).toEqual(
      [
        "https://cheapskit.com/marketplace/lazada",
        "https://cheapskit.com/marketplace/shopee",
        "https://cheapskit.com/marketplace/tiktok-shop",
        "https://cheapskit.com/marketplace/zalora",
      ].sort()
    );
  });

  it('never includes "other" — a display-only bucket with no real marketplace row/page', async () => {
    const entries = await sitemap();

    expect(entries.map((entry) => entry.url)).not.toContain("https://cheapskit.com/marketplace/other");
  });
});
