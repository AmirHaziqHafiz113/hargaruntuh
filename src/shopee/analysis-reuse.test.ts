import { describe, expect, it, vi } from "vitest";

// analysis-reuse.ts imports recheck.ts (for isMarketRefreshDue/extractMarketCheckedAt),
// which transitively imports @/ingestion/repository -> @/lib/supabase-admin — mocked
// here purely so module evaluation succeeds; no test below touches the DB.
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import { canReuseRecentAnalysis } from "./analysis-reuse";

const NOW = new Date("2026-01-01T12:00:00.000Z");
const FRESH_VERIFIED_AT = "2026-01-01T00:00:00.000Z"; // 12h ago, well within the 24h market-refresh window

function baseInput() {
  return {
    currentPrice: 100,
    storedCurrentPrice: 100,
    availability: "in_stock" as const,
    reason: { marketBenchmarkVerifiedAt: FRESH_VERIFIED_AT },
    now: NOW,
  };
}

describe("canReuseRecentAnalysis", () => {
  it("K: same price, in stock, fresh benchmark -> reuse", () => {
    expect(canReuseRecentAnalysis(baseInput())).toBe(true);
  });

  it("does not reuse when the current price differs from the stored price", () => {
    expect(canReuseRecentAnalysis({ ...baseInput(), currentPrice: 95 })).toBe(false);
  });

  it("does not reuse when there is no stored price to compare against", () => {
    expect(canReuseRecentAnalysis({ ...baseInput(), storedCurrentPrice: null })).toBe(false);
  });

  it("does not reuse when the product is out of stock — the fresh capture is never skipped", () => {
    expect(canReuseRecentAnalysis({ ...baseInput(), availability: "out_of_stock" })).toBe(false);
  });

  it("does not reuse when availability is unknown", () => {
    expect(canReuseRecentAnalysis({ ...baseInput(), availability: null })).toBe(false);
  });

  it("does not reuse when the market benchmark has gone stale (>= 24h)", () => {
    const staleReason = { marketBenchmarkVerifiedAt: "2025-12-31T00:00:00.000Z" }; // 36h before NOW

    expect(canReuseRecentAnalysis({ ...baseInput(), reason: staleReason })).toBe(false);
  });

  it("does not reuse when there is no benchmark-freshness marker at all (treated as due, never assumed fresh)", () => {
    expect(canReuseRecentAnalysis({ ...baseInput(), reason: {} })).toBe(false);
    expect(canReuseRecentAnalysis({ ...baseInput(), reason: null })).toBe(false);
  });
});
