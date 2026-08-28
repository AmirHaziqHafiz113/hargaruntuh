import { describe, expect, it } from "vitest";

import { parseAdminListingFilters } from "./listing-filters";
import { ADMIN_LISTINGS_PAGE_SIZE } from "./types";

describe("parseAdminListingFilters — pageSize", () => {
  it("defaults to ADMIN_LISTINGS_PAGE_SIZE when missing", () => {
    expect(parseAdminListingFilters({}).pageSize).toBe(ADMIN_LISTINGS_PAGE_SIZE);
  });

  it("accepts an allowed page size", () => {
    expect(parseAdminListingFilters({ pageSize: "50" }).pageSize).toBe(50);
    expect(parseAdminListingFilters({ pageSize: "100" }).pageSize).toBe(100);
  });

  it("falls back to the default for a disallowed page size — never an arbitrary admin-supplied value", () => {
    expect(parseAdminListingFilters({ pageSize: "5000" }).pageSize).toBe(ADMIN_LISTINGS_PAGE_SIZE);
    expect(parseAdminListingFilters({ pageSize: "1" }).pageSize).toBe(ADMIN_LISTINGS_PAGE_SIZE);
  });

  it("falls back to the default for non-numeric input", () => {
    expect(parseAdminListingFilters({ pageSize: "fifty" }).pageSize).toBe(ADMIN_LISTINGS_PAGE_SIZE);
  });
});

describe("parseAdminListingFilters — params preserved alongside pageSize", () => {
  it("preserves query/filter/sort together with an explicit pageSize", () => {
    const filters = parseAdminListingFilters({
      q: "phone",
      marketplace: "shopee",
      merchant: "acme",
      active: "active",
      deal: "active",
      priceHealth: "stale",
      sort: "highest-price",
      pageSize: "50",
    });

    expect(filters.query).toBe("phone");
    expect(filters.marketplaceSlug).toBe("shopee");
    expect(filters.merchantQuery).toBe("acme");
    expect(filters.active).toBe("active");
    expect(filters.deal).toBe("active");
    expect(filters.priceHealth).toBe("stale");
    expect(filters.sort).toBe("highest-price");
    expect(filters.pageSize).toBe(50);
  });
});
