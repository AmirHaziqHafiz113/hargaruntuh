import { describe, expect, it } from "vitest";

import { dedupeImageUrls, selectProductImageCandidates } from "./selection";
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

describe("dedupeImageUrls", () => {
  it("drops nulls/undefined and preserves first-occurrence order", () => {
    expect(dedupeImageUrls([null, "a", undefined, "b", "a"])).toEqual(["a", "b"]);
  });

  it("returns an empty array when nothing is usable", () => {
    expect(dedupeImageUrls([null, undefined])).toEqual([]);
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
