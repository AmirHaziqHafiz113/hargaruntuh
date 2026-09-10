import { describe, expect, it } from "vitest";

import {
  buildAdminAnalyticsTabHref,
  parseAdminAnalyticsDealFilters,
  parseAdminAnalyticsProductFilters,
  parseAdminAnalyticsRecentClicksFilters,
  parseAdminAnalyticsSharedFilters,
  parseAdminAnalyticsTab,
} from "./filters";

const NOW = new Date("2026-08-27T10:00:00.000Z");

describe("parseAdminAnalyticsSharedFilters", () => {
  it("defaults to the 30d range with no filters", () => {
    const filters = parseAdminAnalyticsSharedFilters({}, NOW);

    expect(filters.range.preset).toBe("30d");
    expect(filters.marketplaceSlug).toBeUndefined();
    expect(filters.placement).toBeUndefined();
    expect(filters.campaign).toBeUndefined();
  });

  it("parses a valid preset and marketplace/placement/campaign filters", () => {
    const filters = parseAdminAnalyticsSharedFilters(
      { range: "7d", marketplace: "shopee", placement: "deal-card", campaign: "eoy-sale" },
      NOW
    );

    expect(filters.range.preset).toBe("7d");
    expect(filters.marketplaceSlug).toBe("shopee");
    expect(filters.placement).toBe("deal-card");
    expect(filters.campaign).toBe("eoy-sale");
  });

  it("falls back to the default range for an unrecognized preset value", () => {
    const filters = parseAdminAnalyticsSharedFilters({ range: "DROP TABLE affiliate_clicks" }, NOW);

    expect(filters.range.preset).toBe("30d");
  });

  it("resolves a valid custom range via from/to", () => {
    const filters = parseAdminAnalyticsSharedFilters({ range: "custom", from: "2026-08-01", to: "2026-08-05" }, NOW);

    expect(filters.range.preset).toBe("custom");
  });
});

describe("parseAdminAnalyticsProductFilters", () => {
  it("defaults to sort=clicks, page 1, pageSize 10", () => {
    const filters = parseAdminAnalyticsProductFilters({});

    expect(filters).toEqual({ query: "", sort: "clicks", page: 1, pageSize: 10 });
  });

  it("reads its own productsX-prefixed params, ignoring unrelated ones", () => {
    const filters = parseAdminAnalyticsProductFilters({
      productsQ: "monitor",
      productsSort: "price",
      productsPage: "2",
      productsPageSize: "50",
      dealsPage: "9", // must not leak into product filters
    });

    expect(filters).toEqual({ query: "monitor", sort: "price", page: 2, pageSize: 50 });
  });

  it("falls back for an invalid sort value", () => {
    expect(parseAdminAnalyticsProductFilters({ productsSort: "revenue" }).sort).toBe("clicks");
  });
});

describe("parseAdminAnalyticsDealFilters", () => {
  it("defaults to status=all, sort=clicks", () => {
    const filters = parseAdminAnalyticsDealFilters({});

    expect(filters.status).toBe("all");
    expect(filters.sort).toBe("clicks");
  });

  it("reads its own dealsX-prefixed params", () => {
    const filters = parseAdminAnalyticsDealFilters({ dealsStatus: "active", dealsSort: "score", dealsQ: "earbuds" });

    expect(filters).toEqual({ query: "earbuds", status: "active", sort: "score", page: 1, pageSize: 10 });
  });

  it("falls back for an unrecognized status", () => {
    expect(parseAdminAnalyticsDealFilters({ dealsStatus: "banana" }).status).toBe("all");
  });
});

describe("parseAdminAnalyticsRecentClicksFilters", () => {
  it("defaults to order=desc (latest first), page 1, pageSize 25", () => {
    const filters = parseAdminAnalyticsRecentClicksFilters({});

    expect(filters).toEqual({ query: "", order: "desc", page: 1, pageSize: 25 });
  });

  it("reads its own clicksX-prefixed params", () => {
    const filters = parseAdminAnalyticsRecentClicksFilters({ clicksQ: "earbuds", clicksOrder: "asc", clicksPage: "3" });

    expect(filters).toEqual({ query: "earbuds", order: "asc", page: 3, pageSize: 25 });
  });

  it("trims and caps search length", () => {
    const long = "x".repeat(500);

    expect(parseAdminAnalyticsRecentClicksFilters({ clicksQ: `  ${long}  ` }).query.length).toBe(100);
  });
});

describe("parseAdminAnalyticsTab (Admin IA cleanup, section 5C, letter R)", () => {
  it("R: defaults to \"overview\" with no ?tab param", () => {
    expect(parseAdminAnalyticsTab({})).toBe("overview");
  });

  it("R: reads a valid tab value", () => {
    expect(parseAdminAnalyticsTab({ tab: "products" })).toBe("products");
    expect(parseAdminAnalyticsTab({ tab: "deals" })).toBe("deals");
    expect(parseAdminAnalyticsTab({ tab: "sources" })).toBe("sources");
    expect(parseAdminAnalyticsTab({ tab: "campaigns" })).toBe("campaigns");
  });

  it("R: an unrecognized tab value falls back to \"overview\", never a broken/blank page", () => {
    expect(parseAdminAnalyticsTab({ tab: "not-a-real-tab" })).toBe("overview");
  });
});

describe("buildAdminAnalyticsTabHref (Admin IA cleanup, section 5C, letter R)", () => {
  it("R: sets ?tab= on an otherwise-empty query", () => {
    expect(buildAdminAnalyticsTabHref({}, "products")).toBe("/admin/analytics?tab=products");
  });

  it("R: preserves every OTHER existing filter when switching tabs — never resets range/marketplace/etc.", () => {
    const href = buildAdminAnalyticsTabHref({ range: "7d", marketplace: "shopee", tab: "overview" }, "deals");
    const params = new URLSearchParams(href.split("?")[1]);

    expect(params.get("tab")).toBe("deals");
    expect(params.get("range")).toBe("7d");
    expect(params.get("marketplace")).toBe("shopee");
  });

  it("R: linkable/back-forward-safe — the href is a real, parseable /admin/analytics URL", () => {
    const href = buildAdminAnalyticsTabHref({}, "sources");

    expect(href.startsWith("/admin/analytics?")).toBe(true);
  });
});
