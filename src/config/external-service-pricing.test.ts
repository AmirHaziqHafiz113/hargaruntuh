import { describe, expect, it } from "vitest";

import { estimateDeepSeekCostUsd, estimateTavilyCostUsd, formatEstimatedCostUsd, TAVILY_PRICING } from "./external-service-pricing";

describe("estimateDeepSeekCostUsd (task section K: cost from factual usage)", () => {
  it("computes cost from real input/output token counts at the configured rates", () => {
    const cost = estimateDeepSeekCostUsd(1_000_000, 1_000_000);

    expect(cost).toBeCloseTo(0.27 + 1.1, 5);
  });

  it("returns 0 for zero usage — never a fabricated baseline cost", () => {
    expect(estimateDeepSeekCostUsd(0, 0)).toBe(0);
  });

  it("applies the cheaper cache-hit rate only to the cached portion of input tokens", () => {
    const withoutCache = estimateDeepSeekCostUsd(1_000_000, 0);
    const withCache = estimateDeepSeekCostUsd(1_000_000, 0, 1_000_000);

    expect(withCache).toBeLessThan(withoutCache);
  });
});

describe("estimateTavilyCostUsd (task section J: Tavily estimate is clearly conditional on a documented credit assumption)", () => {
  it("computes cost from a real search count", () => {
    expect(estimateTavilyCostUsd(10)).toBeCloseTo(0.08, 5);
  });

  it("returns 0 for zero searches", () => {
    expect(estimateTavilyCostUsd(0)).toBe(0);
  });

  it("applies the documented creditsPerSearch assumption, not a hidden constant", () => {
    expect(TAVILY_PRICING.creditsPerSearch).toBe(1);
    expect(estimateTavilyCostUsd(5)).toBeCloseTo(5 * TAVILY_PRICING.creditsPerSearch * TAVILY_PRICING.usdPerCredit, 5);
  });
});

describe("formatEstimatedCostUsd", () => {
  it("formats a normal cost with 2 decimals", () => {
    expect(formatEstimatedCostUsd(1.2345)).toBe("$1.23");
  });

  it("never silently rounds a tiny real cost to $0.00", () => {
    expect(formatEstimatedCostUsd(0.0031)).toBe("$0.0031");
  });

  it("shows exactly $0.00 for a genuine zero", () => {
    expect(formatEstimatedCostUsd(0)).toBe("$0.00");
  });
});
