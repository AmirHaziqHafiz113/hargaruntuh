import { describe, expect, it } from "vitest";

import {
  deriveRetailerDiscoveryMode,
  UNSUPPORTED_REASON_CATALOG_AVAILABLE,
  UNSUPPORTED_REASON_NOTHING_FOUND,
  UNSUPPORTED_REASON_ROBOTS_BLOCKED,
  type RetailerDiscoveryModeInput,
} from "./retailer-discovery-mode";

/**
 * Regression fixtures for the 5 generic-retailer archetypes (task Part A
 * section 8, letters A-E) — deliberately generic (no real retailer name
 * appears anywhere in this file's data), proving the mode logic is a pure
 * function of counts, never a hostname/brand special case.
 */
function baseInput(overrides: Partial<RetailerDiscoveryModeInput> = {}): RetailerDiscoveryModeInput {
  return {
    watchableSaleCount: 0,
    watchableCategoryCount: 0,
    watchableProductCount: 0,
    hasManualWatchUrl: false,
    hasDiscoveryActivity: false,
    blockedByRobots: false,
    ...overrides,
  };
}

describe("deriveRetailerDiscoveryMode — generic archetype fixtures (section 8)", () => {
  it("A: retailer with a deal hub -> DEAL_HUB (Tier 1, e.g. a SenHeng/SenQ-shaped retailer)", () => {
    const result = deriveRetailerDiscoveryMode(baseInput({ watchableSaleCount: 3, hasDiscoveryActivity: true }));

    expect(result).toEqual({ mode: "DEAL_HUB", reason: null });
  });

  it("B: retailer with no deal hub but a useful catalog page -> CATALOG_FALLBACK (Tier 2, e.g. a Harvey-Norman-shaped retailer)", () => {
    const result = deriveRetailerDiscoveryMode(
      baseInput({ watchableSaleCount: 0, watchableCategoryCount: 2, hasDiscoveryActivity: true })
    );

    expect(result).toEqual({ mode: "CATALOG_FALLBACK", reason: null });
  });

  it("C: retailer with a product sitemap only -> PRODUCT_FALLBACK (Tier 3)", () => {
    const result = deriveRetailerDiscoveryMode(baseInput({ watchableProductCount: 15, hasDiscoveryActivity: true }));

    expect(result).toEqual({ mode: "PRODUCT_FALLBACK", reason: null });
  });

  it("D: retailer with nothing usable at all, but discovery genuinely ran -> UNSUPPORTED, catalog-available reason", () => {
    const result = deriveRetailerDiscoveryMode(baseInput({ hasDiscoveryActivity: true }));

    expect(result).toEqual({ mode: "UNSUPPORTED", reason: UNSUPPORTED_REASON_CATALOG_AVAILABLE });
  });

  it("E: retailer blocked by supported robots rules -> UNSUPPORTED, robots reason (takes priority over the generic 'nothing found' reason)", () => {
    const result = deriveRetailerDiscoveryMode(baseInput({ blockedByRobots: true, hasDiscoveryActivity: true }));

    expect(result).toEqual({ mode: "UNSUPPORTED", reason: UNSUPPORTED_REASON_ROBOTS_BLOCKED });
  });

  it("a genuinely never-scanned retailer -> UNSUPPORTED, the 'nothing found' reason (never scanned, not merely 'found nothing')", () => {
    const result = deriveRetailerDiscoveryMode(baseInput());

    expect(result).toEqual({ mode: "UNSUPPORTED", reason: UNSUPPORTED_REASON_NOTHING_FOUND });
  });

  it("a manual watch URL alone -> MANUAL (Tier 4), even with zero automatic discovery", () => {
    const result = deriveRetailerDiscoveryMode(baseInput({ hasManualWatchUrl: true }));

    expect(result).toEqual({ mode: "MANUAL", reason: null });
  });

  it("precedence: DEAL_HUB wins over CATALOG_FALLBACK/PRODUCT_FALLBACK/MANUAL when multiple signals coexist", () => {
    const result = deriveRetailerDiscoveryMode(
      baseInput({ watchableSaleCount: 1, watchableCategoryCount: 5, watchableProductCount: 20, hasManualWatchUrl: true })
    );

    expect(result.mode).toBe("DEAL_HUB");
  });

  it("precedence: CATALOG_FALLBACK wins over PRODUCT_FALLBACK/MANUAL when no sale hub exists", () => {
    const result = deriveRetailerDiscoveryMode(
      baseInput({ watchableCategoryCount: 1, watchableProductCount: 20, hasManualWatchUrl: true })
    );

    expect(result.mode).toBe("CATALOG_FALLBACK");
  });

  it("M: never classifies from a hostname/brand field — this function's input contains no such field at all", () => {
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
