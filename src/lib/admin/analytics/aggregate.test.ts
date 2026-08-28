import { describe, expect, it } from "vitest";

import {
  aggregateByCampaign,
  aggregateByDeal,
  aggregateByListing,
  aggregateByMarketplace,
  aggregateByPlacement,
  countUniqueListings,
  distinctCampaigns,
  distinctPlacements,
  percentageOf,
  type ClickRecord,
} from "./aggregate";

function click(overrides: Partial<ClickRecord> = {}): ClickRecord {
  return {
    listingId: "listing-1",
    dealId: null,
    marketplaceId: "mp-shopee",
    placement: "product-page",
    campaign: null,
    clickedAt: "2026-08-27T00:00:00.000Z",
    ...overrides,
  };
}

describe("percentageOf", () => {
  it("computes a percentage rounded to one decimal", () => {
    expect(percentageOf(1, 3)).toBe(33.3);
  });

  it("returns 0 for zero total — never NaN/Infinity", () => {
    expect(percentageOf(0, 0)).toBe(0);
    expect(Number.isFinite(percentageOf(5, 0))).toBe(true);
  });

  it("returns 100 when count equals total", () => {
    expect(percentageOf(4, 4)).toBe(100);
  });
});

describe("aggregateByListing", () => {
  it("counts clicks per listing and tracks the latest click", () => {
    const clicks = [
      click({ listingId: "a", clickedAt: "2026-08-25T00:00:00.000Z" }),
      click({ listingId: "a", clickedAt: "2026-08-27T00:00:00.000Z" }),
      click({ listingId: "b", clickedAt: "2026-08-26T00:00:00.000Z" }),
    ];

    const result = aggregateByListing(clicks);
    const a = result.find((entry) => entry.id === "a");
    const b = result.find((entry) => entry.id === "b");

    expect(a).toEqual({ id: "a", clicks: 2, latestClickAt: "2026-08-27T00:00:00.000Z" });
    expect(b).toEqual({ id: "b", clicks: 1, latestClickAt: "2026-08-26T00:00:00.000Z" });
  });

  it("returns an empty array for zero clicks", () => {
    expect(aggregateByListing([])).toEqual([]);
  });

  it("ranks most-clicked first", () => {
    const clicks = [click({ listingId: "low" }), click({ listingId: "high" }), click({ listingId: "high" })];

    expect(aggregateByListing(clicks).map((entry) => entry.id)).toEqual(["high", "low"]);
  });
});

describe("aggregateByDeal", () => {
  it("excludes clicks with no deal_id", () => {
    const clicks = [click({ dealId: null }), click({ dealId: "deal-1" })];

    const result = aggregateByDeal(clicks);

    expect(result).toEqual([{ id: "deal-1", clicks: 1, latestClickAt: "2026-08-27T00:00:00.000Z" }]);
  });
});

describe("aggregateByMarketplace", () => {
  it("computes clicks and percentage per marketplace", () => {
    const clicks = [
      click({ marketplaceId: "shopee" }),
      click({ marketplaceId: "shopee" }),
      click({ marketplaceId: "shopee" }),
      click({ marketplaceId: "lazada" }),
    ];

    const result = aggregateByMarketplace(clicks);

    expect(result).toEqual([
      { marketplaceId: "shopee", clicks: 3, percentage: 75 },
      { marketplaceId: "lazada", clicks: 1, percentage: 25 },
    ]);
  });

  it("handles zero clicks without crashing", () => {
    expect(aggregateByMarketplace([])).toEqual([]);
  });
});

describe("aggregateByPlacement / aggregateByCampaign — null handling", () => {
  it("groups a null placement into label: null (Unattributed)", () => {
    const clicks = [click({ placement: null }), click({ placement: null }), click({ placement: "deal-card" })];

    const result = aggregateByPlacement(clicks);

    expect(result).toEqual([
      { label: null, clicks: 2, percentage: expect.closeTo(66.7, 1) },
      { label: "deal-card", clicks: 1, percentage: expect.closeTo(33.3, 1) },
    ]);
  });

  it("treats a blank string the same as null", () => {
    const clicks = [click({ placement: "   " })];

    expect(aggregateByPlacement(clicks)).toEqual([{ label: null, clicks: 1, percentage: 100 }]);
  });

  it("campaign follows the same null-handling rule", () => {
    const clicks = [click({ campaign: null }), click({ campaign: "eoy-sale" })];

    const result = aggregateByCampaign(clicks);

    expect(result.find((entry) => entry.label === null)).toBeDefined();
    expect(result.find((entry) => entry.label === "eoy-sale")).toBeDefined();
  });
});

describe("distinctPlacements / distinctCampaigns", () => {
  it("returns only real, non-null values — never a hardcoded list", () => {
    const clicks = [
      click({ placement: "homepage" }),
      click({ placement: "homepage" }),
      click({ placement: null }),
      click({ placement: "search" }),
    ];

    expect(distinctPlacements(clicks).sort()).toEqual(["homepage", "search"]);
  });

  it("returns an empty array when every click is unattributed", () => {
    expect(distinctCampaigns([click({ campaign: null })])).toEqual([]);
  });
});

describe("countUniqueListings", () => {
  it("counts distinct listing ids", () => {
    const clicks = [click({ listingId: "a" }), click({ listingId: "a" }), click({ listingId: "b" })];

    expect(countUniqueListings(clicks)).toBe(2);
  });

  it("is 0 for zero clicks", () => {
    expect(countUniqueListings([])).toBe(0);
  });
});
