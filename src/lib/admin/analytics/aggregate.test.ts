import { describe, expect, it } from "vitest";

import {
  aggregateByCampaign,
  aggregateByCountry,
  aggregateByDeal,
  aggregateByDevice,
  aggregateByListing,
  aggregateByMarketplace,
  aggregateByPlacement,
  aggregateByProduct,
  aggregateBySource,
  countUniqueListings,
  countUniqueVisitors,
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
    productId: null,
    source: null,
    visitorHash: null,
    deviceType: null,
    countryCode: null,
    ...overrides,
  };
}

describe("aggregateByDevice", () => {
  it("E: groups by device type and computes shares that sum to ~100%", () => {
    const clicks = [
      click({ deviceType: "mobile" }),
      click({ deviceType: "mobile" }),
      click({ deviceType: "mobile" }),
      click({ deviceType: "desktop" }),
    ];

    const result = aggregateByDevice(clicks);
    const totalPercentage = result.reduce((sum, entry) => sum + entry.percentage, 0);

    expect(result.find((entry) => entry.label === "mobile")?.clicks).toBe(3);
    expect(result.find((entry) => entry.label === "desktop")?.clicks).toBe(1);
    expect(totalPercentage).toBeCloseTo(100, 0);
  });

  it("treats a null device type as Unattributed (label: null), never a fabricated device", () => {
    const result = aggregateByDevice([click({ deviceType: null })]);

    expect(result).toEqual([{ label: null, clicks: 1, uniqueClicks: 0, percentage: 100 }]);
  });
});

describe("aggregateByCountry", () => {
  it("groups by country code", () => {
    const result = aggregateByCountry([click({ countryCode: "MY" }), click({ countryCode: "MY" }), click({ countryCode: "SG" })]);

    expect(result.find((entry) => entry.label === "MY")?.clicks).toBe(2);
    expect(result.find((entry) => entry.label === "SG")?.clicks).toBe(1);
  });
});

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

    expect(a).toEqual({ id: "a", clicks: 2, uniqueClicks: 0, latestClickAt: "2026-08-27T00:00:00.000Z" });
    expect(b).toEqual({ id: "b", clicks: 1, uniqueClicks: 0, latestClickAt: "2026-08-26T00:00:00.000Z" });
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

    expect(result).toEqual([{ id: "deal-1", clicks: 1, uniqueClicks: 0, latestClickAt: "2026-08-27T00:00:00.000Z" }]);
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
      { marketplaceId: "shopee", clicks: 3, uniqueClicks: 0, percentage: 75 },
      { marketplaceId: "lazada", clicks: 1, uniqueClicks: 0, percentage: 25 },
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
      { label: null, clicks: 2, uniqueClicks: 0, percentage: expect.closeTo(66.7, 1) },
      { label: "deal-card", clicks: 1, uniqueClicks: 0, percentage: expect.closeTo(33.3, 1) },
    ]);
  });

  it("treats a blank string the same as null", () => {
    const clicks = [click({ placement: "   " })];

    expect(aggregateByPlacement(clicks)).toEqual([{ label: null, clicks: 1, uniqueClicks: 0, percentage: 100 }]);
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

describe("M: countUniqueVisitors — approximate unique clicks via distinct visitor_hash", () => {
  it("counts distinct non-null visitor hashes", () => {
    const clicks = [click({ visitorHash: "h1" }), click({ visitorHash: "h1" }), click({ visitorHash: "h2" })];

    expect(countUniqueVisitors(clicks)).toBe(2);
  });

  it("never counts a null visitor_hash as a unique visitor", () => {
    const clicks = [click({ visitorHash: null }), click({ visitorHash: null })];

    expect(countUniqueVisitors(clicks)).toBe(0);
  });

  it("is 0 for zero clicks", () => {
    expect(countUniqueVisitors([])).toBe(0);
  });
});

describe("N: aggregateByProduct", () => {
  it("groups clicks by product_id, tracking unique clicks per product", () => {
    const clicks = [
      click({ productId: "product-1", visitorHash: "h1" }),
      click({ productId: "product-1", visitorHash: "h1" }),
      click({ productId: "product-1", visitorHash: "h2" }),
      click({ productId: "product-2", visitorHash: "h3" }),
    ];

    const result = aggregateByProduct(clicks);
    const p1 = result.find((entry) => entry.id === "product-1");
    const p2 = result.find((entry) => entry.id === "product-2");

    expect(p1).toMatchObject({ clicks: 3, uniqueClicks: 2 });
    expect(p2).toMatchObject({ clicks: 1, uniqueClicks: 1 });
  });

  it("excludes clicks with no resolvable product_id", () => {
    const clicks = [click({ productId: null }), click({ productId: "product-1" })];

    expect(aggregateByProduct(clicks)).toHaveLength(1);
  });
});

describe("O: aggregateBySource", () => {
  it("groups by source, tracking clicks/unique/percentage", () => {
    const clicks = [
      click({ source: "x", visitorHash: "h1" }),
      click({ source: "x", visitorHash: "h2" }),
      click({ source: "threads", visitorHash: "h1" }),
      click({ source: null }),
    ];

    const result = aggregateBySource(clicks);

    expect(result.find((e) => e.label === "x")).toMatchObject({ clicks: 2, uniqueClicks: 2 });
    expect(result.find((e) => e.label === "threads")).toMatchObject({ clicks: 1, uniqueClicks: 1 });
    expect(result.find((e) => e.label === null)).toMatchObject({ clicks: 1 });
  });
});
