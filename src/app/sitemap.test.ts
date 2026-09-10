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

describe("sitemap — static informational/legal pages (SEO/organic-discovery readiness task, section 2)", () => {
  it("includes about, contact, terms, privacy, and affiliate-disclosure", async () => {
    const entries = await sitemap();
    const urls = entries.map((entry) => entry.url);

    expect(urls).toContain("https://cheapskit.com/about");
    expect(urls).toContain("https://cheapskit.com/contact");
    expect(urls).toContain("https://cheapskit.com/terms");
    expect(urls).toContain("https://cheapskit.com/privacy");
    expect(urls).toContain("https://cheapskit.com/affiliate-disclosure");
  });

  it("C: includes /how-it-works (its own page, no longer a homepage anchor)", async () => {
    const entries = await sitemap();
    const urls = entries.map((entry) => entry.url);

    expect(urls).toContain("https://cheapskit.com/how-it-works");
  });
});

describe("sitemap — never includes non-canonical/low-value URLs (SEO/organic-discovery readiness task, section 2)", () => {
  it("never includes /admin, /go, /search, or a query-string variant of any listing page", async () => {
    const entries = await sitemap();
    const urls = entries.map((entry) => entry.url);

    for (const url of urls) {
      expect(url).not.toContain("/admin");
      expect(url).not.toContain("/go/");
      expect(url).not.toContain("/search");
      expect(url).not.toContain("?");
    }
  });
});
