import { describe, expect, it } from "vitest";

import { parseAdminOperationalEventFilters } from "./filters";
import { ADMIN_OPERATIONAL_PAGE_SIZE, DEFAULT_ADMIN_OPERATIONAL_SORT } from "./types";

describe("parseAdminOperationalEventFilters — defaults", () => {
  it("defaults every field safely for an empty searchParams object", () => {
    const filters = parseAdminOperationalEventFilters({});

    expect(filters).toEqual({
      query: "",
      severity: "all",
      eventType: "all",
      sourceId: undefined,
      acknowledged: "all",
      timeRange: "all",
      sort: DEFAULT_ADMIN_OPERATIONAL_SORT,
      page: 1,
      pageSize: ADMIN_OPERATIONAL_PAGE_SIZE,
    });
  });
});

describe("parseAdminOperationalEventFilters — pageSize (25/50/100 requirement)", () => {
  it("accepts 25/50/100", () => {
    expect(parseAdminOperationalEventFilters({ pageSize: "25" }).pageSize).toBe(25);
    expect(parseAdminOperationalEventFilters({ pageSize: "50" }).pageSize).toBe(50);
    expect(parseAdminOperationalEventFilters({ pageSize: "100" }).pageSize).toBe(100);
  });

  it("falls back to the default for a disallowed page size", () => {
    expect(parseAdminOperationalEventFilters({ pageSize: "9999" }).pageSize).toBe(ADMIN_OPERATIONAL_PAGE_SIZE);
    expect(parseAdminOperationalEventFilters({ pageSize: "1" }).pageSize).toBe(ADMIN_OPERATIONAL_PAGE_SIZE);
  });
});

describe("parseAdminOperationalEventFilters — sort allowlist", () => {
  it("accepts every documented sort mode", () => {
    for (const sort of ["newest", "oldest", "severity"] as const) {
      expect(parseAdminOperationalEventFilters({ sort }).sort).toBe(sort);
    }
  });

  it("falls back to the default for an unrecognized sort value — never an arbitrary column name", () => {
    expect(parseAdminOperationalEventFilters({ sort: "occurred_at; drop table operational_events;" }).sort).toBe(
      DEFAULT_ADMIN_OPERATIONAL_SORT
    );
  });
});

describe("parseAdminOperationalEventFilters — severity/eventType/acknowledged/timeRange allowlists", () => {
  it("accepts a known severity", () => {
    expect(parseAdminOperationalEventFilters({ severity: "critical" }).severity).toBe("critical");
  });

  it("falls back to all for an unknown severity", () => {
    expect(parseAdminOperationalEventFilters({ severity: "apocalyptic" }).severity).toBe("all");
  });

  it("accepts a known event type", () => {
    expect(parseAdminOperationalEventFilters({ eventType: "source_import_stuck" }).eventType).toBe(
      "source_import_stuck"
    );
  });

  it("falls back to all for an unknown event type", () => {
    expect(parseAdminOperationalEventFilters({ eventType: "made_up_event" }).eventType).toBe("all");
  });

  it("accepts acknowledged/unacknowledged", () => {
    expect(parseAdminOperationalEventFilters({ acknowledged: "acknowledged" }).acknowledged).toBe("acknowledged");
    expect(parseAdminOperationalEventFilters({ acknowledged: "unacknowledged" }).acknowledged).toBe("unacknowledged");
  });

  it("falls back to all for an unknown acknowledged value", () => {
    expect(parseAdminOperationalEventFilters({ acknowledged: "maybe" }).acknowledged).toBe("all");
  });

  it("accepts a known time range", () => {
    expect(parseAdminOperationalEventFilters({ timeRange: "7d" }).timeRange).toBe("7d");
  });

  it("falls back to all for an unknown time range", () => {
    expect(parseAdminOperationalEventFilters({ timeRange: "3 fortnights" }).timeRange).toBe("all");
  });
});

describe("parseAdminOperationalEventFilters — search query", () => {
  it("trims and collapses whitespace", () => {
    expect(parseAdminOperationalEventFilters({ q: "  shopee   my  " }).query).toBe("shopee my");
  });
});

describe("parseAdminOperationalEventFilters — params preserved together", () => {
  it("parses every field independently in one call", () => {
    const sourceId = "123e4567-e89b-12d3-a456-426614174000";
    const filters = parseAdminOperationalEventFilters({
      q: "stuck",
      severity: "warning",
      eventType: "source_import_stuck",
      sourceId,
      acknowledged: "unacknowledged",
      timeRange: "24h",
      sort: "severity",
      page: "2",
      pageSize: "50",
    });

    expect(filters).toEqual({
      query: "stuck",
      severity: "warning",
      eventType: "source_import_stuck",
      sourceId,
      acknowledged: "unacknowledged",
      timeRange: "24h",
      sort: "severity",
      page: 2,
      pageSize: 50,
    });
  });
});
