import { describe, expect, it } from "vitest";

import { parseAdminImportFilters } from "./filters";
import { ADMIN_IMPORTS_PAGE_SIZE } from "./types";

describe("parseAdminImportFilters — pageSize", () => {
  it("defaults to ADMIN_IMPORTS_PAGE_SIZE when missing", () => {
    expect(parseAdminImportFilters({}).pageSize).toBe(ADMIN_IMPORTS_PAGE_SIZE);
  });

  it("accepts an allowed page size", () => {
    expect(parseAdminImportFilters({ pageSize: "50" }).pageSize).toBe(50);
    expect(parseAdminImportFilters({ pageSize: "100" }).pageSize).toBe(100);
  });

  it("falls back to the default for a disallowed page size — never an arbitrary admin-supplied value", () => {
    expect(parseAdminImportFilters({ pageSize: "5000" }).pageSize).toBe(ADMIN_IMPORTS_PAGE_SIZE);
    expect(parseAdminImportFilters({ pageSize: "1" }).pageSize).toBe(ADMIN_IMPORTS_PAGE_SIZE);
  });

  it("falls back to the default for non-numeric input", () => {
    expect(parseAdminImportFilters({ pageSize: "fifty" }).pageSize).toBe(ADMIN_IMPORTS_PAGE_SIZE);
  });
});

describe("parseAdminImportFilters — search query", () => {
  it("defaults to an empty query when missing", () => {
    expect(parseAdminImportFilters({}).query).toBe("");
  });

  it("trims and collapses whitespace", () => {
    expect(parseAdminImportFilters({ q: "  lazada   my  " }).query).toBe("lazada my");
  });

  it("passes a well-formed run id through untouched", () => {
    const runId = "123e4567-e89b-12d3-a456-426614174000";

    expect(parseAdminImportFilters({ q: runId }).query).toBe(runId);
  });
});

describe("parseAdminImportFilters — search resets page to 1 alongside other filters", () => {
  it("still defaults page to 1 when a search query is present", () => {
    const filters = parseAdminImportFilters({ q: "lazada" });

    expect(filters.page).toBe(1);
  });

  it("preserves other filters/sort alongside a search query", () => {
    const filters = parseAdminImportFilters({ q: "lazada", status: "succeeded", sort: "oldest", pageSize: "50" });

    expect(filters.query).toBe("lazada");
    expect(filters.status).toBe("succeeded");
    expect(filters.sort).toBe("oldest");
    expect(filters.pageSize).toBe(50);
  });
});
