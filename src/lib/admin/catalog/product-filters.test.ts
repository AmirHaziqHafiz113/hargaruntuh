import { describe, expect, it } from "vitest";

import { parseAdminProductFilters } from "./product-filters";
import { ADMIN_PRODUCTS_PAGE_SIZE } from "./types";

describe("parseAdminProductFilters — pageSize", () => {
  it("defaults to ADMIN_PRODUCTS_PAGE_SIZE when missing", () => {
    expect(parseAdminProductFilters({}).pageSize).toBe(ADMIN_PRODUCTS_PAGE_SIZE);
  });

  it("accepts an allowed page size", () => {
    expect(parseAdminProductFilters({ pageSize: "50" }).pageSize).toBe(50);
    expect(parseAdminProductFilters({ pageSize: "100" }).pageSize).toBe(100);
  });

  it("falls back to the default for a disallowed page size — never an arbitrary admin-supplied value", () => {
    expect(parseAdminProductFilters({ pageSize: "5000" }).pageSize).toBe(ADMIN_PRODUCTS_PAGE_SIZE);
    expect(parseAdminProductFilters({ pageSize: "1" }).pageSize).toBe(ADMIN_PRODUCTS_PAGE_SIZE);
  });

  it("falls back to the default for non-numeric input", () => {
    expect(parseAdminProductFilters({ pageSize: "fifty" }).pageSize).toBe(ADMIN_PRODUCTS_PAGE_SIZE);
  });
});

describe("parseAdminProductFilters — params preserved alongside pageSize", () => {
  it("preserves query/filter/sort together with an explicit pageSize", () => {
    const filters = parseAdminProductFilters({
      q: "phone",
      category: "electronics",
      marketplace: "shopee",
      deal: "active",
      availability: "active-listings",
      sort: "lowest-price",
      pageSize: "100",
    });

    expect(filters.query).toBe("phone");
    expect(filters.categorySlug).toBe("electronics");
    expect(filters.marketplaceSlug).toBe("shopee");
    expect(filters.deal).toBe("active");
    expect(filters.availability).toBe("active-listings");
    expect(filters.sort).toBe("lowest-price");
    expect(filters.pageSize).toBe(100);
  });
});

describe("parseAdminProductFilters — visibility", () => {
  it("defaults to 'active' (excludes archived, includes hidden) when missing", () => {
    expect(parseAdminProductFilters({}).visibility).toBe("active");
  });

  it("accepts 'archived' and 'all'", () => {
    expect(parseAdminProductFilters({ visibility: "archived" }).visibility).toBe("archived");
    expect(parseAdminProductFilters({ visibility: "all" }).visibility).toBe("all");
  });

  it("falls back to the default for an unrecognized value", () => {
    expect(parseAdminProductFilters({ visibility: "bogus" }).visibility).toBe("active");
  });
});
