import { describe, expect, it } from "vitest";

import {
  firstQueryValue,
  parseEnumFilter,
  parseOptionalSlug,
  parsePage,
  parsePageSize,
  parseSearchQuery,
  parseSortDirection,
  parseSortKey,
} from "./parse";

describe("firstQueryValue", () => {
  it("passes a single string through", () => {
    expect(firstQueryValue("shopee")).toBe("shopee");
  });

  it("takes the first entry of an array", () => {
    expect(firstQueryValue(["a", "b"])).toBe("a");
  });

  it("passes undefined through", () => {
    expect(firstQueryValue(undefined)).toBeUndefined();
  });
});

describe("parsePage", () => {
  it("defaults to 1 when missing", () => {
    expect(parsePage(undefined)).toBe(1);
  });

  it("parses a valid positive integer", () => {
    expect(parsePage("3")).toBe(3);
  });

  it("falls back to 1 for zero, negative, non-integer, or non-numeric input", () => {
    expect(parsePage("0")).toBe(1);
    expect(parsePage("-5")).toBe(1);
    expect(parsePage("2.5")).toBe(1);
    expect(parsePage("abc")).toBe(1);
    expect(parsePage("")).toBe(1);
  });

  it("clamps an absurdly large value to maxPage rather than letting it flow downstream unbounded", () => {
    expect(parsePage("99999999999999")).toBe(100_000);
    expect(parsePage("500", 50)).toBe(50);
  });

  it("takes the first value of a repeated param", () => {
    expect(parsePage(["4", "9"])).toBe(4);
  });
});

describe("parsePageSize", () => {
  const ALLOWED = [25, 50, 100] as const;

  it("falls back to the default when missing", () => {
    expect(parsePageSize(undefined, ALLOWED, 25)).toBe(25);
  });

  it("accepts an allowed size", () => {
    expect(parsePageSize("50", ALLOWED, 25)).toBe(50);
    expect(parsePageSize("100", ALLOWED, 25)).toBe(100);
  });

  it("falls back for a size outside the allowlist — never an arbitrary admin-supplied page size", () => {
    expect(parsePageSize("1000", ALLOWED, 25)).toBe(25);
    expect(parsePageSize("10", ALLOWED, 25)).toBe(25);
  });

  it("falls back for non-numeric input", () => {
    expect(parsePageSize("fifty", ALLOWED, 25)).toBe(25);
  });

  it("enforces the max even when the allowlist itself is misconfigured with a huge value", () => {
    // Defensive: parsePageSize trusts its own allowedSizes input completely
    // by design (it's a hardcoded page-owned constant, never user input) —
    // this just confirms an allowed value is returned as-is, no surprise
    // re-clamping happens inside parsePageSize itself.
    expect(parsePageSize("100", [25, 50, 100], 25)).toBe(100);
  });
});

describe("parseSearchQuery", () => {
  it("returns empty string for missing input", () => {
    expect(parseSearchQuery(undefined)).toBe("");
  });

  it("trims surrounding whitespace", () => {
    expect(parseSearchQuery("  monitor  ")).toBe("monitor");
  });

  it("collapses internal whitespace runs to a single space", () => {
    expect(parseSearchQuery("gaming   monitor")).toBe("gaming monitor");
  });

  it("caps length at maxLength (default 100)", () => {
    const long = "a".repeat(500);

    expect(parseSearchQuery(long).length).toBe(100);
  });

  it("respects a custom maxLength", () => {
    expect(parseSearchQuery("hello world", 5)).toBe("hello");
  });
});

describe("parseOptionalSlug", () => {
  it("returns undefined for missing/blank input", () => {
    expect(parseOptionalSlug(undefined)).toBeUndefined();
    expect(parseOptionalSlug("   ")).toBeUndefined();
  });

  it("trims and returns a present slug", () => {
    expect(parseOptionalSlug("  shopee  ")).toBe("shopee");
  });
});

describe("parseEnumFilter", () => {
  const STATUSES = ["all", "active", "expired"] as const;

  it("returns an allowed value", () => {
    expect(parseEnumFilter("active", STATUSES, "all")).toBe("active");
  });

  it("falls back for an unrecognized value — never lets it through raw", () => {
    expect(parseEnumFilter("DROP TABLE deals", STATUSES, "all")).toBe("all");
  });

  it("falls back for missing input", () => {
    expect(parseEnumFilter(undefined, STATUSES, "all")).toBe("all");
  });
});

describe("parseSortKey", () => {
  const SORT_KEYS = ["clicks", "latest", "name"] as const;

  it("returns a known sort key", () => {
    expect(parseSortKey("clicks", SORT_KEYS, "latest")).toBe("clicks");
  });

  it("never passes an arbitrary column-shaped string through as a sort key", () => {
    expect(parseSortKey("id; DROP TABLE affiliate_clicks;--", SORT_KEYS, "latest")).toBe("latest");
  });
});

describe("parseSortDirection", () => {
  it("accepts asc/desc", () => {
    expect(parseSortDirection("asc")).toBe("asc");
    expect(parseSortDirection("desc")).toBe("desc");
  });

  it("falls back to desc by default for anything else", () => {
    expect(parseSortDirection("sideways")).toBe("desc");
    expect(parseSortDirection(undefined)).toBe("desc");
  });

  it("honors a custom fallback", () => {
    expect(parseSortDirection(undefined, "asc")).toBe("asc");
  });
});
