import { describe, expect, it } from "vitest";

import {
  classifyListingFreshness,
  classifyListingSourceKind,
  formatFreshnessAge,
  refreshMethodLabel,
  summarizeProductFreshness,
  type ListingFreshnessEntry,
} from "./freshness-rules";

const NOW = new Date("2026-09-08T12:00:00.000Z");

describe("classifyListingSourceKind", () => {
  it("classifies shopee separately from other marketplace platforms and website retailers", () => {
    expect(classifyListingSourceKind("shopee")).toBe("shopee");
    expect(classifyListingSourceKind("lazada")).toBe("marketplace_connector");
    expect(classifyListingSourceKind("senheng")).toBe("website_retailer");
  });
});

describe("classifyListingFreshness (task section 2)", () => {
  it("D: no last_seen_at -> NEVER_CHECKED", () => {
    expect(classifyListingFreshness(null, "website_retailer", NOW)).toEqual({ status: "NEVER_CHECKED", ageMs: null });
  });

  it("A: checked within 24h -> FRESH", () => {
    const oneHourAgo = new Date(NOW.getTime() - 60 * 60 * 1000).toISOString();

    expect(classifyListingFreshness(oneHourAgo, "website_retailer", NOW).status).toBe("FRESH");
  });

  it("B: checked >24h and <=72h -> STALE for a website retailer", () => {
    const thirtyHoursAgo = new Date(NOW.getTime() - 30 * 60 * 60 * 1000).toISOString();

    expect(classifyListingFreshness(thirtyHoursAgo, "website_retailer", NOW).status).toBe("STALE");
  });

  it("C: checked >72h -> VERY_STALE for a website retailer", () => {
    const fourDaysAgo = new Date(NOW.getTime() - 96 * 60 * 60 * 1000).toISOString();

    expect(classifyListingFreshness(fourDaysAgo, "website_retailer", NOW).status).toBe("VERY_STALE");
  });

  it("E: a stale Shopee listing (>24h) is MANUAL_REFRESH_REQUIRED, never STALE/VERY_STALE", () => {
    const thirtyHoursAgo = new Date(NOW.getTime() - 30 * 60 * 60 * 1000).toISOString();
    const fiveDaysAgo = new Date(NOW.getTime() - 5 * 24 * 60 * 60 * 1000).toISOString();

    expect(classifyListingFreshness(thirtyHoursAgo, "shopee", NOW).status).toBe("MANUAL_REFRESH_REQUIRED");
    expect(classifyListingFreshness(fiveDaysAgo, "shopee", NOW).status).toBe("MANUAL_REFRESH_REQUIRED");
  });

  it("a recently-captured Shopee listing is still FRESH — MANUAL_REFRESH_REQUIRED only applies once it ages past the fresh window", () => {
    const tenMinutesAgo = new Date(NOW.getTime() - 10 * 60 * 1000).toISOString();

    expect(classifyListingFreshness(tenMinutesAgo, "shopee", NOW).status).toBe("FRESH");
  });

  it("a never-checked Shopee listing is NEVER_CHECKED, not MANUAL_REFRESH_REQUIRED (a more severe, distinct state)", () => {
    expect(classifyListingFreshness(null, "shopee", NOW).status).toBe("NEVER_CHECKED");
  });
});

describe("refreshMethodLabel", () => {
  it("returns truthful, source-specific labels — Shopee is never called 'automatic'", () => {
    expect(refreshMethodLabel("shopee")).toBe("Shopee Browser Capture");
    expect(refreshMethodLabel("website_retailer")).toBe("Scheduled Website Watcher");
    expect(refreshMethodLabel("marketplace_connector")).toBe("Marketplace Connector");
  });
});

describe("formatFreshnessAge", () => {
  it("formats minutes/hours/days deterministically", () => {
    expect(formatFreshnessAge(null)).toBe("Never");
    expect(formatFreshnessAge(5 * 60 * 1000)).toBe("5m");
    expect(formatFreshnessAge(2 * 60 * 60 * 1000 + 15 * 60 * 1000)).toBe("2h 15m");
    expect(formatFreshnessAge(2 * 24 * 60 * 60 * 1000 + 4 * 60 * 60 * 1000)).toBe("2d 4h");
  });
});

describe("summarizeProductFreshness (task section 5)", () => {
  it("F: groups listings by product and reports oldest/newest without hiding individual freshness", () => {
    const entries: ListingFreshnessEntry[] = [
      { listingId: "l1", productId: "p1", marketplaceName: "Shopee", status: "STALE", ageMs: 2 * 24 * 60 * 60 * 1000 + 4 * 60 * 60 * 1000 },
      { listingId: "l2", productId: "p1", marketplaceName: "SenHeng", status: "FRESH", ageMs: 12 * 60 * 1000 },
      { listingId: "l3", productId: "p1", marketplaceName: "Lazada", status: "FRESH", ageMs: 60 * 60 * 1000 },
    ];

    const summaries = summarizeProductFreshness(entries);

    expect(summaries).toHaveLength(1);
    expect(summaries[0].listingCount).toBe(3);
    expect(summaries[0].countsByStatus.FRESH).toBe(2);
    expect(summaries[0].countsByStatus.STALE).toBe(1);
    expect(summaries[0].oldest).toEqual({ marketplaceName: "Shopee", ageMs: 2 * 24 * 60 * 60 * 1000 + 4 * 60 * 60 * 1000 });
    expect(summaries[0].newest).toEqual({ marketplaceName: "SenHeng", ageMs: 12 * 60 * 1000 });
  });

  it("groups multiple products independently", () => {
    const entries: ListingFreshnessEntry[] = [
      { listingId: "l1", productId: "p1", marketplaceName: "Shopee", status: "FRESH", ageMs: 1000 },
      { listingId: "l2", productId: "p2", marketplaceName: "SenHeng", status: "NEVER_CHECKED", ageMs: null },
    ];

    const summaries = summarizeProductFreshness(entries);

    expect(summaries).toHaveLength(2);
    const p2 = summaries.find((s) => s.productId === "p2")!;

    expect(p2.oldest).toBeNull();
    expect(p2.countsByStatus.NEVER_CHECKED).toBe(1);
  });
});
