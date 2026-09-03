import { describe, expect, it } from "vitest";

import { MAX_INLINE_WATCH_RESULTS, buildScanInlineSummary } from "./scan-summary";
import type { ScanSummaryDisplay } from "./scan-types";

function summary(overrides: Partial<ScanSummaryDisplay> = {}): ScanSummaryDisplay {
  return {
    pagesDiscovered: 18,
    candidatesAnalyzed: 18,
    candidatesDeferred: 0,
    dealPagesRegistered: 0,
    verdicts: [],
    aiProvider: "deepseek",
    aiModel: "deepseek-v4-flash",
    ...overrides,
  };
}

describe("buildScanInlineSummary — at most 3 WATCH results inline (Part 20)", () => {
  it("caps topWatch at MAX_INLINE_WATCH_RESULTS", () => {
    const verdicts = Array.from({ length: 6 }, (_, i) => ({
      url: `https://example.com/deal-${i}/`,
      verdict: "WATCH" as const,
      confidence: 70 + i,
      reason: "ok",
    }));

    const result = buildScanInlineSummary(summary({ verdicts, dealPagesRegistered: 3 }));

    expect(result.topWatch).toHaveLength(MAX_INLINE_WATCH_RESULTS);
  });

  it("sorts by confidence descending", () => {
    const verdicts = [
      { url: "https://example.com/low/", verdict: "WATCH" as const, confidence: 71, reason: "ok" },
      { url: "https://example.com/high/", verdict: "WATCH" as const, confidence: 95, reason: "ok" },
    ];

    const result = buildScanInlineSummary(summary({ verdicts, dealPagesRegistered: 2 }));

    expect(result.topWatch.map((v) => v.url)).toEqual(["https://example.com/high/", "https://example.com/low/"]);
  });
});

describe("buildScanInlineSummary — IGNORE never shown inline", () => {
  it("excludes IGNORE verdicts from topWatch", () => {
    const verdicts = [
      { url: "https://example.com/watch/", verdict: "WATCH" as const, confidence: 90, reason: "ok" },
      { url: "https://example.com/ignore/", verdict: "IGNORE" as const, confidence: 5, reason: "terms" },
    ];

    const result = buildScanInlineSummary(summary({ verdicts, dealPagesRegistered: 1 }));

    expect(result.topWatch).toEqual([{ url: "https://example.com/watch/", verdict: "WATCH", confidence: 90, reason: "ok" }]);
  });
});

describe("buildScanInlineSummary — zero deal pages is compact", () => {
  it("empty topWatch, hasResults reflects whether anything was analyzed", () => {
    const result = buildScanInlineSummary(summary({ verdicts: [], dealPagesRegistered: 0 }));

    expect(result.topWatch).toEqual([]);
    expect(result.hasResults).toBe(false);
  });
});

describe("buildScanInlineSummary — passthrough counts", () => {
  it("carries pagesDiscovered/candidatesAnalyzed/candidatesDeferred/dealPagesRegistered verbatim", () => {
    const result = buildScanInlineSummary(
      summary({ pagesDiscovered: 18, candidatesAnalyzed: 15, candidatesDeferred: 4, dealPagesRegistered: 3 })
    );

    expect(result.pagesDiscovered).toBe(18);
    expect(result.candidatesAnalyzed).toBe(15);
    expect(result.candidatesDeferred).toBe(4);
    expect(result.dealPagesRegistered).toBe(3);
  });
});
