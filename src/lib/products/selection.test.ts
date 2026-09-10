import { describe, expect, it } from "vitest";

import { dedupeImageUrls, isUsableImageUrl, selectProductImageCandidates } from "./selection";
import type { PublicProductListing } from "./types";

function listing(overrides: Partial<PublicProductListing> = {}): PublicProductListing {
  return {
    listingId: "listing-1",
    marketplaceName: "Shopee",
    marketplaceSlug: "shopee",
    merchantName: "Shopee Shop",
    externalVariantId: "default",
    title: "Product",
    currentPrice: 100,
    originalPrice: null,
    currency: "MYR",
    imageUrl: null,
    rating: null,
    reviewCount: null,
    stockStatus: null,
    lastSeenAt: "2026-09-08T00:00:00.000Z",
    activeDeal: null,
    ...overrides,
  };
}

describe("isUsableImageUrl — filters malformed/empty candidates before they ever reach DealImage (cleanup task section 5, letter H)", () => {
  it("accepts a normal absolute http(s) URL", () => {
    expect(isUsableImageUrl("https://cf.shopee.com.my/file/listing.jpg")).toBe(true);
    expect(isUsableImageUrl("http://cdn.example.my/a.jpg")).toBe(true);
  });

  it("H: rejects an empty or whitespace-only string", () => {
    expect(isUsableImageUrl("")).toBe(false);
    expect(isUsableImageUrl("   ")).toBe(false);
  });

  it("H: rejects a malformed/unparseable URL", () => {
    expect(isUsableImageUrl("not a url")).toBe(false);
    expect(isUsableImageUrl("://missing-scheme")).toBe(false);
  });

  it("H: rejects a relative path — DealImage's <img src> must always be an absolute URL", () => {
    expect(isUsableImageUrl("/relative/path.jpg")).toBe(false);
  });

  it("H: rejects a non-http(s) scheme (e.g. javascript:/data:)", () => {
    expect(isUsableImageUrl("javascript:alert(1)")).toBe(false);
    expect(isUsableImageUrl("data:image/png;base64,abcd")).toBe(false);
    expect(isUsableImageUrl("ftp://example.com/a.jpg")).toBe(false);
  });
});

describe("dedupeImageUrls", () => {
  it("drops nulls/undefined and preserves first-occurrence order", () => {
    expect(dedupeImageUrls([null, "https://cdn.example.my/a.jpg", undefined, "https://cdn.example.my/b.jpg", "https://cdn.example.my/a.jpg"])).toEqual([
      "https://cdn.example.my/a.jpg",
      "https://cdn.example.my/b.jpg",
    ]);
  });

  it("returns an empty array when nothing is usable", () => {
    expect(dedupeImageUrls([null, undefined])).toEqual([]);
  });

  it("G: an exact duplicate URL collapses to ONE candidate — never retried as a separate candidate", () => {
    const result = dedupeImageUrls([
      "https://cdn.example.my/shared.jpg",
      "https://cdn.example.my/shared.jpg",
      "https://cdn.example.my/shared.jpg",
    ]);

    expect(result).toEqual(["https://cdn.example.my/shared.jpg"]);
  });

  it("H: a malformed candidate is dropped entirely, never even attempted, while a usable one alongside it survives", () => {
    const result = dedupeImageUrls(["not a url", "https://cdn.example.my/good.jpg", "", "  "]);

    expect(result).toEqual(["https://cdn.example.my/good.jpg"]);
  });
});

describe("selectProductImageCandidates", () => {
  it("A: canonical product image is first in the candidate list, ahead of every listing image", () => {
    const result = selectProductImageCandidates({
      imageUrl: "https://cdn.example.my/canonical.jpg",
      listings: [listing({ listingId: "l1", imageUrl: "https://cf.shopee.com.my/file/listing.jpg" })],
    });

    expect(result).toEqual(["https://cdn.example.my/canonical.jpg", "https://cf.shopee.com.my/file/listing.jpg"]);
  });

  it("puts the primary listing's image second when the canonical product image is missing", () => {
    const result = selectProductImageCandidates({
      imageUrl: null,
      listings: [
        listing({ listingId: "l1", currentPrice: 200, imageUrl: "https://cf.shopee.com.my/file/expensive.jpg" }),
        listing({ listingId: "l2", currentPrice: 50, imageUrl: "https://cf.shopee.com.my/file/cheapest.jpg" }),
      ],
    });

    // No active deal on either listing -> selectPrimaryListing ranks by lowest price -> l2 first.
    expect(result).toEqual(["https://cf.shopee.com.my/file/cheapest.jpg", "https://cf.shopee.com.my/file/expensive.jpg"]);
  });

  it("C: includes a third, non-primary listing's image as a further fallback candidate", () => {
    const result = selectProductImageCandidates({
      imageUrl: null,
      listings: [
        listing({ listingId: "l1", currentPrice: 50, imageUrl: null }),
        listing({ listingId: "l2", currentPrice: 80, imageUrl: "https://cdn.example.my/secondary.jpg" }),
      ],
    });

    // l1 is primary (lowest price) but has no image; l2's image still appears as a fallback candidate.
    expect(result).toEqual(["https://cdn.example.my/secondary.jpg"]);
  });

  it("E: deduplicates when the same URL would otherwise appear at multiple priority tiers", () => {
    const result = selectProductImageCandidates({
      imageUrl: "https://cdn.example.my/shared.jpg",
      listings: [listing({ listingId: "l1", imageUrl: "https://cdn.example.my/shared.jpg" })],
    });

    expect(result).toEqual(["https://cdn.example.my/shared.jpg"]);
  });

  it("F: picks a deterministic order among non-primary listings, unaffected by input array order", () => {
    const listings = [
      listing({ listingId: "b-listing", currentPrice: 80, imageUrl: "https://cdn.example.my/b.jpg" }),
      listing({ listingId: "a-listing", currentPrice: 80, imageUrl: "https://cdn.example.my/a.jpg" }),
      listing({ listingId: "primary", currentPrice: 10, imageUrl: null }),
    ];

    const first = selectProductImageCandidates({ imageUrl: null, listings });
    const second = selectProductImageCandidates({ imageUrl: null, listings: [...listings].reverse() });

    expect(first).toEqual(["https://cdn.example.my/a.jpg", "https://cdn.example.my/b.jpg"]);
    expect(second).toEqual(first);
  });

  it("returns an empty array when neither the product nor any listing has an image", () => {
    const result = selectProductImageCandidates({
      imageUrl: null,
      listings: [listing({ imageUrl: null }), listing({ listingId: "l2", imageUrl: null })],
    });

    expect(result).toEqual([]);
  });

  it("returns an empty array for a product with no listings at all and no canonical image", () => {
    expect(selectProductImageCandidates({ imageUrl: null, listings: [] })).toEqual([]);
  });
});
