import { describe, expect, it } from "vitest";

import { toAggregationMeta } from "./types";

describe("toAggregationMeta", () => {
  it("reports truncated:true and the analyzed/true-total counts when the bounded fetch hit its cap", () => {
    expect(
      toAggregationMeta({ analyzedCount: 10_000, totalInRange: 12_345, truncated: true })
    ).toEqual({ status: "ok", analyzedCount: 10_000, totalInRange: 12_345, truncated: true });
  });

  it("reports truncated:false when the range fit entirely within the bound", () => {
    expect(
      toAggregationMeta({ analyzedCount: 42, totalInRange: 42, truncated: false })
    ).toEqual({ status: "ok", analyzedCount: 42, totalInRange: 42, truncated: false });
  });

  it("reports status:error when the underlying fetch failed, never fabricating a truncation state", () => {
    expect(toAggregationMeta(null)).toEqual({ status: "error" });
  });
});
