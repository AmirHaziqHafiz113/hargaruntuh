import { describe, expect, it } from "vitest";

import { isExcludedResult, looksLikeNonCommerceContent, rankResultRelevance } from "./domain-filter";

describe("isExcludedResult", () => {
  // Test F: Shopee/Lazada/TikTok results excluded.
  it("F: excludes Shopee, Lazada, TikTok Shop, Amazon, eBay, Carousell, Mudah, Facebook, Instagram, YouTube, Reddit, Pinterest", () => {
    const blocked = [
      "https://shopee.com.my/product-i.123.456",
      "https://www.lazada.com.my/products/p-1",
      "https://shop.tiktok.com/view/product/1",
      "https://www.amazon.com/dp/B00X",
      "https://www.ebay.com/itm/123",
      "https://www.carousell.com.my/p/item",
      "https://www.mudah.my/item",
      "https://www.facebook.com/marketplace/item/1",
      "https://www.instagram.com/p/abc",
      "https://www.youtube.com/watch?v=abc",
      "https://www.reddit.com/r/malaysia/comments/1",
      "https://www.pinterest.com/pin/1",
    ];

    for (const url of blocked) {
      expect(isExcludedResult(url, "Razer Barracuda X")).toBe(true);
    }
  });

  it("excludes an obvious review/blog/forum/comparison article by title or path", () => {
    expect(isExcludedResult("https://techsite.my/blog/razer-barracuda-x-review", "Razer Barracuda X Review")).toBe(true);
    expect(isExcludedResult("https://lowyat.net/forum/threads/razer-barracuda-x.123", "Razer Barracuda X discussion")).toBe(true);
    expect(isExcludedResult("https://news.my/article/gaming-headsets-2026", "Razer Barracuda X vs Logitech G435")).toBe(true);
  });

  it("does not exclude a plausible retailer product page", () => {
    expect(isExcludedResult("https://machines.com.my/products/razer-barracuda-x", "Razer Barracuda X Wireless Gaming Headset")).toBe(false);
  });

  it("never matches 'review'/'preview' as a mid-word substring", () => {
    expect(looksLikeNonCommerceContent("https://shop.my/products/preview-edition-headset", "Preview Edition Headset")).toBe(false);
  });
});

describe("rankResultRelevance", () => {
  it("scores a title/URL that mentions the query tokens higher than one that doesn't", () => {
    const tokens = ["razer", "barracuda"];

    const strong = rankResultRelevance("https://machines.com.my/razer-barracuda-x", "Razer Barracuda X Wireless Headset - Buy Online", tokens);
    const weak = rankResultRelevance("https://machines.com.my/some-other-item", "Some Other Item", tokens);

    expect(strong).toBeGreaterThan(weak);
  });
});
