import { describe, expect, it } from "vitest";

import { parseAdminDealFilters } from "./filters";
import { ADMIN_DEALS_PAGE_SIZE } from "./types";

describe("parseAdminDealFilters — pageSize", () => {
  it("defaults to ADMIN_DEALS_PAGE_SIZE when missing", () => {
    expect(parseAdminDealFilters({}).pageSize).toBe(ADMIN_DEALS_PAGE_SIZE);
  });

  it("accepts an allowed page size", () => {
    expect(parseAdminDealFilters({ pageSize: "50" }).pageSize).toBe(50);
    expect(parseAdminDealFilters({ pageSize: "100" }).pageSize).toBe(100);
  });

  it("falls back to the default for a disallowed page size — never an arbitrary admin-supplied value", () => {
    expect(parseAdminDealFilters({ pageSize: "5000" }).pageSize).toBe(ADMIN_DEALS_PAGE_SIZE);
    expect(parseAdminDealFilters({ pageSize: "1" }).pageSize).toBe(ADMIN_DEALS_PAGE_SIZE);
  });

  it("falls back to the default for non-numeric input", () => {
    expect(parseAdminDealFilters({ pageSize: "fifty" }).pageSize).toBe(ADMIN_DEALS_PAGE_SIZE);
  });
});
