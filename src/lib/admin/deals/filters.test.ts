import { describe, expect, it } from "vitest";

import { parseAdminDealFilters } from "./filters";
import { ADMIN_DEALS_PAGE_SIZE, DEFAULT_ADMIN_DEAL_STATUS_FILTER } from "./types";

describe("parseAdminDealFilters — status (Step 1 Part 17: defaults to Deals Worth Publishing)", () => {
  it("defaults to 'active' when no ?status= is supplied at all", () => {
    expect(parseAdminDealFilters({}).status).toBe("active");
    expect(DEFAULT_ADMIN_DEAL_STATUS_FILTER).toBe("active");
  });

  it("respects an explicit ?status=all — an admin can still see every deal", () => {
    expect(parseAdminDealFilters({ status: "all" }).status).toBe("all");
  });

  it("respects any other explicit valid status", () => {
    expect(parseAdminDealFilters({ status: "candidate" }).status).toBe("candidate");
    expect(parseAdminDealFilters({ status: "expired" }).status).toBe("expired");
  });

  it("falls back to the default for an invalid status value — never an arbitrary admin-supplied value", () => {
    expect(parseAdminDealFilters({ status: "not-a-real-status" }).status).toBe(DEFAULT_ADMIN_DEAL_STATUS_FILTER);
  });
});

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
