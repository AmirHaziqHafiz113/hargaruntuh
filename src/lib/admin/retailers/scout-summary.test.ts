import { describe, expect, it } from "vitest";

import type { FindDealPagesSummary } from "./scout-types";
import { MAX_INLINE_WATCH_RESULTS, buildFindDealPagesInlineSummary } from "./scout-summary";

function summary(overrides: Partial<FindDealPagesSummary> = {}): FindDealPagesSummary {
  return {
    candidatesAnalyzed: 19,
    verdicts: [],
    registered: 0,
    failedFinalQualification: 0,
    aiProvider: "deepseek",
    aiModel: "deepseek-v4-flash",
    ...overrides,
  };
}

describe("buildFindDealPagesInlineSummary — at most 3 WATCH results inline (Part F)", () => {
  it("caps topWatch at MAX_INLINE_WATCH_RESULTS even with more WATCH verdicts", () => {
    const verdicts = Array.from({ length: 6 }, (_, i) => ({
      url: `https://example.com/deal-${i}/`,
      verdict: "WATCH" as const,
      confidence: 50 + i,
      reason: "ok",
    }));

    const result = buildFindDealPagesInlineSummary(summary({ verdicts, registered: 3 }));

    expect(result.topWatch).toHaveLength(MAX_INLINE_WATCH_RESULTS);
  });

  it("sorts topWatch by confidence descending", () => {
    const verdicts = [
      { url: "https://example.com/low/", verdict: "WATCH" as const, confidence: 60, reason: "ok" },
      { url: "https://example.com/high/", verdict: "WATCH" as const, confidence: 95, reason: "ok" },
      { url: "https://example.com/mid/", verdict: "WATCH" as const, confidence: 75, reason: "ok" },
    ];

    const result = buildFindDealPagesInlineSummary(summary({ verdicts, registered: 3 }));

    expect(result.topWatch.map((v) => v.url)).toEqual(["https://example.com/high/", "https://example.com/mid/", "https://example.com/low/"]);
  });
});

describe("buildFindDealPagesInlineSummary — IGNORE results never shown inline (Part F)", () => {
  it("excludes IGNORE verdicts from topWatch entirely", () => {
    const verdicts = [
      { url: "https://example.com/watch/", verdict: "WATCH" as const, confidence: 90, reason: "ok" },
      { url: "https://example.com/ignore-1/", verdict: "IGNORE" as const, confidence: 5, reason: "terms" },
      { url: "https://example.com/ignore-2/", verdict: "IGNORE" as const, confidence: 8, reason: "faq" },
    ];

    const result = buildFindDealPagesInlineSummary(summary({ verdicts, registered: 1 }));

    expect(result.topWatch).toEqual([{ url: "https://example.com/watch/", verdict: "WATCH", confidence: 90, reason: "ok" }]);
  });
});

describe("buildFindDealPagesInlineSummary — full results still available (Part G)", () => {
  it("hasResults is true whenever the run analyzed at least one candidate, even with zero WATCH verdicts", () => {
    const verdicts = [{ url: "https://example.com/ignore/", verdict: "IGNORE" as const, confidence: 5, reason: "terms" }];

    const result = buildFindDealPagesInlineSummary(summary({ verdicts, registered: 0 }));

    expect(result.hasResults).toBe(true);
    expect(result.topWatch).toEqual([]);
  });
});

describe("buildFindDealPagesInlineSummary — zero-WATCH state is compact (Part F)", () => {
  it("topWatch is empty and hasResults reflects whether anything was analyzed at all", () => {
    const result = buildFindDealPagesInlineSummary(summary({ verdicts: [], registered: 0, candidatesAnalyzed: 0 }));

    expect(result.topWatch).toEqual([]);
    expect(result.hasResults).toBe(false);
    expect(result.candidatesAnalyzed).toBe(0);
  });
});

describe("buildFindDealPagesInlineSummary — registered count passed through", () => {
  it("carries candidatesAnalyzed and registered verbatim", () => {
    const result = buildFindDealPagesInlineSummary(summary({ candidatesAnalyzed: 19, registered: 3 }));

    expect(result.candidatesAnalyzed).toBe(19);
    expect(result.registered).toBe(3);
  });
});
