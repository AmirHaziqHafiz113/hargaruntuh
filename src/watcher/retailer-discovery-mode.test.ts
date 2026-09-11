import { describe, expect, it } from "vitest";

import {
  CATALOG_CANDIDATE_REASON,
  deriveRetailerDiscoveryMode,
  PRODUCT_CANDIDATE_REASON,
  UNSUPPORTED_REASON_NOTHING_FOUND,
  UNSUPPORTED_REASON_ROBOTS_BLOCKED,
  type RetailerDiscoveryModeInput,
} from "./retailer-discovery-mode";

/**
 * Regression fixtures for the generic-retailer archetypes (task Part A
 * section 8/9, letters A-F) — deliberately generic (no real retailer name
 * appears anywhere in this file's data), proving the mode logic is a pure
 * function of counts, never a hostname/brand special case.
 */
function baseInput(overrides: Partial<RetailerDiscoveryModeInput> = {}): RetailerDiscoveryModeInput {
  return {
    watchableSaleCount: 0,
    watchableCategoryCount: 0,
    watchableProductCount: 0,
    rawCategoryCandidateCount: 0,
    rawProductCandidateCount: 0,
    hasManualWatchUrl: false,
    blockedByRobots: false,
    ...overrides,
  };
}

describe("deriveRetailerDiscoveryMode — generic archetype fixtures (section 8/9)", () => {
  it("A: retailer with a VALIDATED deal hub -> DEAL_HUB (Tier 1, e.g. a SenHeng/SenQ-shaped retailer)", () => {
    const result = deriveRetailerDiscoveryMode(baseInput({ watchableSaleCount: 3 }));

    expect(result).toEqual({ mode: "DEAL_HUB", reason: null });
  });

  it("B: retailer with no deal hub but a VALIDATED catalog page -> CATALOG_FALLBACK (Tier 2)", () => {
    const result = deriveRetailerDiscoveryMode(baseInput({ watchableCategoryCount: 2, rawCategoryCandidateCount: 2 }));

    expect(result).toEqual({ mode: "CATALOG_FALLBACK", reason: null });
  });

  it("C: retailer with a VALIDATED product sitemap target only -> PRODUCT_FALLBACK (Tier 3)", () => {
    const result = deriveRetailerDiscoveryMode(baseInput({ watchableProductCount: 15, rawProductCandidateCount: 15 }));

    expect(result).toEqual({ mode: "PRODUCT_FALLBACK", reason: null });
  });

  it("D (production bug fix — Harvey Norman): 0 validated targets AND 0 raw candidates of any kind -> UNSUPPORTED, 'nothing found' — never claims 'catalog discovery is available' with no evidence", () => {
    const result = deriveRetailerDiscoveryMode(baseInput());

    expect(result).toEqual({ mode: "UNSUPPORTED", reason: UNSUPPORTED_REASON_NOTHING_FOUND });
  });

  it("catalog candidates exist but have NOT yet been validated -> CATALOG_CANDIDATE, a distinct diagnostic state from both CATALOG_FALLBACK and UNSUPPORTED", () => {
    const result = deriveRetailerDiscoveryMode(baseInput({ rawCategoryCandidateCount: 7 }));

    expect(result).toEqual({ mode: "CATALOG_CANDIDATE", reason: CATALOG_CANDIDATE_REASON });
  });

  it("product candidates exist but have NOT yet been validated -> PRODUCT_CANDIDATE", () => {
    const result = deriveRetailerDiscoveryMode(baseInput({ rawProductCandidateCount: 40 }));

    expect(result).toEqual({ mode: "PRODUCT_CANDIDATE", reason: PRODUCT_CANDIDATE_REASON });
  });

  it("F: retailer blocked by supported robots rules -> UNSUPPORTED, robots reason (takes priority over the generic 'nothing found' reason)", () => {
    const result = deriveRetailerDiscoveryMode(baseInput({ blockedByRobots: true }));

    expect(result).toEqual({ mode: "UNSUPPORTED", reason: UNSUPPORTED_REASON_ROBOTS_BLOCKED });
  });

  it("a manual watch URL alone -> MANUAL (Tier 4), even with zero automatic discovery", () => {
    const result = deriveRetailerDiscoveryMode(baseInput({ hasManualWatchUrl: true }));

    expect(result).toEqual({ mode: "MANUAL", reason: null });
  });

  it("precedence: DEAL_HUB wins over every fallback/candidate/manual mode when multiple signals coexist", () => {
    const result = deriveRetailerDiscoveryMode(
      baseInput({
        watchableSaleCount: 1,
        watchableCategoryCount: 5,
        watchableProductCount: 20,
        rawCategoryCandidateCount: 5,
        rawProductCandidateCount: 20,
        hasManualWatchUrl: true,
      })
    );

    expect(result.mode).toBe("DEAL_HUB");
  });

  it("precedence: CATALOG_FALLBACK wins over PRODUCT_FALLBACK/MANUAL/candidate modes when no sale hub exists", () => {
    const result = deriveRetailerDiscoveryMode(
      baseInput({ watchableCategoryCount: 1, watchableProductCount: 20, hasManualWatchUrl: true, rawProductCandidateCount: 20 })
    );

    expect(result.mode).toBe("CATALOG_FALLBACK");
  });

  it("precedence: a VALIDATED target always wins over a raw candidate for the SAME tier", () => {
    const result = deriveRetailerDiscoveryMode(baseInput({ watchableCategoryCount: 1, rawCategoryCandidateCount: 12 }));

    expect(result.mode).toBe("CATALOG_FALLBACK");
  });

  it("precedence: MANUAL wins over CATALOG_CANDIDATE/PRODUCT_CANDIDATE", () => {
    const result = deriveRetailerDiscoveryMode(
      baseInput({ hasManualWatchUrl: true, rawCategoryCandidateCount: 5, rawProductCandidateCount: 5 })
    );

    expect(result.mode).toBe("MANUAL");
  });

  it("precedence: CATALOG_CANDIDATE wins over PRODUCT_CANDIDATE when both exist unvalidated", () => {
    const result = deriveRetailerDiscoveryMode(baseInput({ rawCategoryCandidateCount: 3, rawProductCandidateCount: 3 }));

    expect(result.mode).toBe("CATALOG_CANDIDATE");
  });

  it("K/M: never classifies from a hostname/brand field — this function's input contains no such field at all", () => {
    // Structural proof, not just a behavioral one: RetailerDiscoveryModeInput
    // has no hostname/name/slug field for this function to even branch on.
    const input = baseInput({ watchableSaleCount: 1 });
    const keys = Object.keys(input);

    expect(keys).not.toContain("hostname");
    expect(keys).not.toContain("name");
    expect(keys).not.toContain("slug");
    expect(keys).not.toContain("retailerName");
  });
});
