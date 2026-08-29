import { describe, expect, it } from "vitest";

import { parseAdminSocialFilters } from "./filters";
import { ADMIN_SOCIAL_PAGE_SIZE, DEFAULT_ADMIN_SOCIAL_SORT } from "./types";

describe("parseAdminSocialFilters — defaults", () => {
  it("defaults every field safely for an empty searchParams object", () => {
    const filters = parseAdminSocialFilters({});

    expect(filters).toEqual({
      query: "",
      status: "all",
      platform: "all",
      generationSource: "all",
      retry: "all",
      marketplaceSlug: undefined,
      dealId: undefined,
      sort: DEFAULT_ADMIN_SOCIAL_SORT,
      page: 1,
      pageSize: ADMIN_SOCIAL_PAGE_SIZE,
    });
  });
});

describe("parseAdminSocialFilters — pageSize (search/filter/sort/pagination requirement)", () => {
  it("accepts 25/50/100", () => {
    expect(parseAdminSocialFilters({ pageSize: "25" }).pageSize).toBe(25);
    expect(parseAdminSocialFilters({ pageSize: "50" }).pageSize).toBe(50);
    expect(parseAdminSocialFilters({ pageSize: "100" }).pageSize).toBe(100);
  });

  it("falls back to the default for a disallowed page size", () => {
    expect(parseAdminSocialFilters({ pageSize: "9999" }).pageSize).toBe(ADMIN_SOCIAL_PAGE_SIZE);
  });
});

describe("parseAdminSocialFilters — sort allowlist", () => {
  it("accepts every documented sort mode", () => {
    for (const sort of ["newest", "oldest", "scheduled-soonest", "status"] as const) {
      expect(parseAdminSocialFilters({ sort }).sort).toBe(sort);
    }
  });

  it("falls back to the default for an unrecognized sort value — never an arbitrary column name", () => {
    expect(parseAdminSocialFilters({ sort: "product-name" }).sort).toBe(DEFAULT_ADMIN_SOCIAL_SORT);
    expect(parseAdminSocialFilters({ sort: "; drop table social_posts;" }).sort).toBe(DEFAULT_ADMIN_SOCIAL_SORT);
  });
});

describe("parseAdminSocialFilters — status/platform allowlists", () => {
  it("accepts a known status", () => {
    expect(parseAdminSocialFilters({ status: "pending_review" }).status).toBe("pending_review");
  });

  it("falls back to all for an unknown status", () => {
    expect(parseAdminSocialFilters({ status: "bogus" }).status).toBe("all");
  });

  it("accepts a known platform", () => {
    expect(parseAdminSocialFilters({ platform: "telegram" }).platform).toBe("telegram");
  });

  it("falls back to all for an unknown platform", () => {
    expect(parseAdminSocialFilters({ platform: "myspace" }).platform).toBe("all");
  });

  it("accepts a known threads platform value", () => {
    expect(parseAdminSocialFilters({ platform: "threads" }).platform).toBe("threads");
  });
});

describe("parseAdminSocialFilters — generation source filter (task: automatic deal -> social queue)", () => {
  it("accepts 'manual'", () => {
    expect(parseAdminSocialFilters({ generationSource: "manual" }).generationSource).toBe("manual");
  });

  it("accepts 'automated'", () => {
    expect(parseAdminSocialFilters({ generationSource: "automated" }).generationSource).toBe("automated");
  });

  it("falls back to 'all' for an unrecognized value", () => {
    expect(parseAdminSocialFilters({ generationSource: "ai" }).generationSource).toBe("all");
  });

  it("defaults to 'all' when absent", () => {
    expect(parseAdminSocialFilters({}).generationSource).toBe("all");
  });
});

describe("parseAdminSocialFilters — retry filter (task: social publishing outbox)", () => {
  it("accepts 'retry_pending'", () => {
    expect(parseAdminSocialFilters({ retry: "retry_pending" }).retry).toBe("retry_pending");
  });

  it("falls back to 'all' for an unrecognized value", () => {
    expect(parseAdminSocialFilters({ retry: "yes" }).retry).toBe("all");
  });

  it("defaults to 'all' when absent", () => {
    expect(parseAdminSocialFilters({}).retry).toBe("all");
  });
});

describe("parseAdminSocialFilters — search query", () => {
  it("trims and collapses whitespace", () => {
    expect(parseAdminSocialFilters({ q: "  gaming   monitor  " }).query).toBe("gaming monitor");
  });
});

describe("parseAdminSocialFilters — params preserved together", () => {
  it("parses every field independently in one call", () => {
    const filters = parseAdminSocialFilters({
      q: "monitor",
      status: "approved",
      platform: "facebook",
      generationSource: "automated",
      retry: "retry_pending",
      marketplace: "shopee",
      sort: "scheduled-soonest",
      page: "3",
      pageSize: "50",
    });

    expect(filters).toEqual({
      query: "monitor",
      status: "approved",
      platform: "facebook",
      generationSource: "automated",
      retry: "retry_pending",
      marketplaceSlug: "shopee",
      dealId: undefined,
      sort: "scheduled-soonest",
      page: 3,
      pageSize: 50,
    });
  });

  it("reads the unlisted dealId param used by the /admin/deals integration link", () => {
    const dealId = "123e4567-e89b-12d3-a456-426614174000";

    expect(parseAdminSocialFilters({ dealId }).dealId).toBe(dealId);
  });
});
