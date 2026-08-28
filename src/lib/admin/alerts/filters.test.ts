import { describe, expect, it } from "vitest";

import { parseAdminAlertFilters } from "./filters";
import { ADMIN_ALERT_PAGE_SIZE, DEFAULT_ADMIN_ALERT_SORT } from "./types";

describe("parseAdminAlertFilters — defaults", () => {
  it("defaults every field safely for an empty searchParams object", () => {
    expect(parseAdminAlertFilters({})).toEqual({
      query: "",
      status: "all",
      triggerMode: "all",
      marketplaceSlug: undefined,
      sort: DEFAULT_ADMIN_ALERT_SORT,
      page: 1,
      pageSize: ADMIN_ALERT_PAGE_SIZE,
    });
  });
});

describe("parseAdminAlertFilters — pagination 25/50/100", () => {
  it("accepts 25/50/100", () => {
    expect(parseAdminAlertFilters({ pageSize: "25" }).pageSize).toBe(25);
    expect(parseAdminAlertFilters({ pageSize: "50" }).pageSize).toBe(50);
    expect(parseAdminAlertFilters({ pageSize: "100" }).pageSize).toBe(100);
  });

  it("falls back to the default for a disallowed page size", () => {
    expect(parseAdminAlertFilters({ pageSize: "9999" }).pageSize).toBe(ADMIN_ALERT_PAGE_SIZE);
  });
});

describe("parseAdminAlertFilters — sort allowlist", () => {
  it("accepts every documented sort mode", () => {
    for (const sort of ["newest", "oldest", "recently-triggered", "target-price"] as const) {
      expect(parseAdminAlertFilters({ sort }).sort).toBe(sort);
    }
  });

  it("falls back to the default for an unrecognized sort value — never an arbitrary column name", () => {
    expect(parseAdminAlertFilters({ sort: "product-name" }).sort).toBe(DEFAULT_ADMIN_ALERT_SORT);
    expect(parseAdminAlertFilters({ sort: "; drop table price_alerts;" }).sort).toBe(DEFAULT_ADMIN_ALERT_SORT);
  });
});

describe("parseAdminAlertFilters — status/triggerMode allowlists", () => {
  it("accepts a known status", () => {
    expect(parseAdminAlertFilters({ status: "pending_confirmation" }).status).toBe("pending_confirmation");
  });

  it("falls back to all for an unknown status", () => {
    expect(parseAdminAlertFilters({ status: "bogus" }).status).toBe("all");
  });

  it("accepts a known trigger mode", () => {
    expect(parseAdminAlertFilters({ triggerMode: "any_price_drop" }).triggerMode).toBe("any_price_drop");
  });

  it("falls back to all for an unknown trigger mode", () => {
    expect(parseAdminAlertFilters({ triggerMode: "percentage_drop" }).triggerMode).toBe("all");
  });
});

describe("parseAdminAlertFilters — search query", () => {
  it("trims and collapses whitespace", () => {
    expect(parseAdminAlertFilters({ q: "  gaming   monitor  " }).query).toBe("gaming monitor");
  });
});

describe("parseAdminAlertFilters — every field parses independently in one call", () => {
  it("preserves query/filter/sort/pageSize together", () => {
    const filters = parseAdminAlertFilters({
      q: "monitor",
      status: "active",
      triggerMode: "target_price",
      marketplace: "shopee",
      sort: "target-price",
      page: "3",
      pageSize: "50",
    });

    expect(filters).toEqual({
      query: "monitor",
      status: "active",
      triggerMode: "target_price",
      marketplaceSlug: "shopee",
      sort: "target-price",
      page: 3,
      pageSize: 50,
    });
  });
});
