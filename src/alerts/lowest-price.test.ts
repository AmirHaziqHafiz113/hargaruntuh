import { describe, expect, it } from "vitest";

import { selectLowestActiveListingPrice } from "./lowest-price";

describe("selectLowestActiveListingPrice — product-level policy: never mix listing prices", () => {
  it("returns null for an empty listing set", () => {
    expect(selectLowestActiveListingPrice([])).toBeNull();
  });

  it("returns the only listing when there is exactly one", () => {
    const listings = [{ listingId: "a", currentPrice: 100 }];

    expect(selectLowestActiveListingPrice(listings)).toEqual(listings[0]);
  });

  it("picks the genuinely lowest price across several listings", () => {
    const listings = [
      { listingId: "shopee", currentPrice: 599 },
      { listingId: "lazada", currentPrice: 549 },
      { listingId: "tiktok", currentPrice: 620 },
    ];

    expect(selectLowestActiveListingPrice(listings)).toEqual({ listingId: "lazada", currentPrice: 549 });
  });

  it("breaks a tie deterministically by listingId", () => {
    const listings = [
      { listingId: "zzz", currentPrice: 500 },
      { listingId: "aaa", currentPrice: 500 },
    ];

    expect(selectLowestActiveListingPrice(listings)).toEqual({ listingId: "aaa", currentPrice: 500 });
  });
});
