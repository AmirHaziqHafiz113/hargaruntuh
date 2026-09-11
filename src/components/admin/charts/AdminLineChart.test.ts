import { describe, expect, it } from "vitest";

import type { AdminLineChartPoint, AdminLineChartSeries } from "./AdminLineChart";

/** Q: chart DTOs remain serializable (task section 15 lineage) — the generalized multi-series AdminLineChart props must stay plain data after the Product Freshness reuse. */
describe("AdminLineChart props stay serializable after generalization", () => {
  it("round-trips through JSON.stringify/parse unchanged and contains no functions/Dates", () => {
    const series: AdminLineChartSeries[] = [
      { key: "deepseekCalls", label: "DeepSeek", color: "#2563eb" },
      { key: "tavilyCalls", label: "Tavily", color: "#d97706", dashed: true },
    ];
    const points: AdminLineChartPoint[] = [{ x: "08 Sep", key: "2026-09-08", values: { deepseekCalls: 3, tavilyCalls: 1 } }];

    for (const value of [series, points]) {
      const roundTripped = JSON.parse(JSON.stringify(value));

      expect(roundTripped).toEqual(value);

      const visit = (node: unknown): void => {
        expect(typeof node).not.toBe("function");
        expect(node instanceof Date).toBe(false);

        if (node && typeof node === "object") {
          Object.values(node).forEach(visit);
        }
      };

      visit(value);
    }
  });
});
