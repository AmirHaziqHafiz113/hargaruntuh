import { describe, expect, it } from "vitest";

import { buildAnalyticsInsights } from "./insights";

describe("buildAnalyticsInsights (task section 21: deterministic facts, no AI)", () => {
  it("produces a fact for each dimension that has real data", () => {
    const insights = buildAnalyticsInsights({
      sourceBreakdown: [{ label: "x", clicks: 46, uniqueClicks: 40, percentage: 46 }],
      deviceBreakdown: [{ label: "mobile", clicks: 72, uniqueClicks: 60, percentage: 72 }],
      marketplaceBreakdown: [{ marketplaceName: "Shopee", marketplaceSlug: "shopee", clicks: 80, uniqueClicks: 70, percentage: 80 }],
      topProduct: { name: "Product X", clicks: 12 },
    });

    expect(insights).toEqual([
      "x generated 46% of clicks this period.",
      "mobile generated 72% of clicks this period.",
      "Shopee generated 80% of clicks this period.",
      "Product X received the most affiliate clicks this period.",
    ]);
  });

  it("omits a fact entirely (never fabricates a 0%/N-A sentence) when its underlying data is null or empty", () => {
    const insights = buildAnalyticsInsights({
      sourceBreakdown: null,
      deviceBreakdown: [],
      marketplaceBreakdown: null,
      topProduct: null,
    });

    expect(insights).toEqual([]);
  });

  it("omits a fact when the top entry has zero clicks", () => {
    const insights = buildAnalyticsInsights({
      sourceBreakdown: [{ label: "x", clicks: 0, uniqueClicks: 0, percentage: 0 }],
      deviceBreakdown: null,
      marketplaceBreakdown: null,
      topProduct: null,
    });

    expect(insights).toEqual([]);
  });
});
