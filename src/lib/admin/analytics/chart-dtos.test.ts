import { describe, expect, it } from "vitest";

import {
  formatPeriodOverPeriodChange,
  toBarChartData,
  toClickActivityLineChart,
  toDonutChartData,
} from "./chart-dtos";
import type { AdminAnalyticsDailyClickRow, AdminAnalyticsLabeledEntry } from "./types";

function labeled(label: string | null, clicks: number, percentage: number): AdminAnalyticsLabeledEntry {
  return { label, clicks, uniqueClicks: clicks, percentage };
}

describe("toClickActivityLineChart", () => {
  it("B/C: maps each day to a point carrying total clicks and unique visitors", () => {
    const days: AdminAnalyticsDailyClickRow[] = [
      { date: "2026-09-01", totalClicks: 10, uniqueClicks: 6 },
      { date: "2026-09-02", totalClicks: 0, uniqueClicks: 0 },
    ];

    const chart = toClickActivityLineChart(days);

    expect(chart.points).toEqual([
      { x: "1 Sep", key: "2026-09-01", values: { totalClicks: 10, uniqueVisitors: 6 } },
      { x: "2 Sep", key: "2026-09-02", values: { totalClicks: 0, uniqueVisitors: 0 } },
    ]);
  });

  it("M: an empty series produces an empty-state chart, not a broken one", () => {
    expect(toClickActivityLineChart([]).points).toEqual([]);
    expect(toClickActivityLineChart([]).emptyMessage).toBe("No click data for this period yet.");
  });

  it("N: a single data point still renders", () => {
    const chart = toClickActivityLineChart([{ date: "2026-09-01", totalClicks: 3, uniqueClicks: 2 }]);

    expect(chart.points).toHaveLength(1);
  });
});

describe("toBarChartData", () => {
  it("G: preserves the caller's ordering (rank) — ordering itself is aggregate.ts's own responsibility, verified there", () => {
    const chart = toBarChartData(
      [
        { id: "b", label: "Product B", value: 5 },
        { id: "a", label: "Product A", value: 20 },
      ],
      "clicks",
      "empty"
    );

    expect(chart.items.map((item) => item.id)).toEqual(["b", "a"]);
    expect(chart.items[1].displayValue).toBe("20 clicks");
  });

  it("M: zero items renders the empty state", () => {
    expect(toBarChartData([], "clicks", "No data").items).toEqual([]);
  });
});

describe("toDonutChartData", () => {
  it("D: percentages of all returned slices (including a grouped Other) sum to ~100", () => {
    const entries = [labeled("x", 60, 60), labeled("threads", 30, 30), labeled("tiny-one", 6, 6), labeled("tiny-two", 4, 4)];

    const chart = toDonutChartData(entries, "Unattributed", "empty");
    const totalPercentage = chart.slices.reduce((sum, slice) => sum + slice.percentage, 0);

    expect(totalPercentage).toBeCloseTo(100, 0);
  });

  it("groups slices below the 3% threshold under a deterministic 'Other' bucket rather than showing every tiny category", () => {
    const entries = [labeled("x", 98, 98), labeled("tiny", 2, 2)];

    const chart = toDonutChartData(entries, "Unattributed", "empty");

    expect(chart.slices.map((slice) => slice.label)).toEqual(["x", "Other"]);
    expect(chart.slices[1].value).toBe(2);
  });

  it("maps a null label to the caller-provided unattributed label", () => {
    const chart = toDonutChartData([labeled(null, 100, 100)], "Unattributed", "empty");

    expect(chart.slices[0].label).toBe("Unattributed");
  });

  it("M: zero total clicks produces an empty slice list, not a fabricated 100% slice", () => {
    expect(toDonutChartData([labeled(null, 0, 0)], "Unattributed", "empty").slices).toEqual([]);
  });

  it("assigns colors deterministically by rank order (stable across two identical calls)", () => {
    const entries = [labeled("a", 50, 50), labeled("b", 50, 50)];

    const first = toDonutChartData(entries, "Unattributed", "empty");
    const second = toDonutChartData(entries, "Unattributed", "empty");

    expect(first.slices.map((slice) => slice.color)).toEqual(second.slices.map((slice) => slice.color));
  });
});

describe("formatPeriodOverPeriodChange", () => {
  it("computes a signed percentage change", () => {
    expect(formatPeriodOverPeriodChange(118, 100)).toBe("+18% vs previous period");
    expect(formatPeriodOverPeriodChange(80, 100)).toBe("-20% vs previous period");
  });

  it("returns null (never a fabricated trend) when the previous period had zero clicks", () => {
    expect(formatPeriodOverPeriodChange(50, 0)).toBeNull();
  });
});

describe("O/P: chart DTOs never carry a function, Date, or class instance — safe as Client Component props", () => {
  it("every DTO round-trips through JSON.stringify/parse unchanged", () => {
    const lineChart = toClickActivityLineChart([{ date: "2026-09-01", totalClicks: 1, uniqueClicks: 1 }]);
    const barChart = toBarChartData([{ id: "a", label: "A", value: 1 }], "clicks", "empty");
    const donutChart = toDonutChartData([labeled("a", 1, 100)], "Unattributed", "empty");

    for (const dto of [lineChart, barChart, donutChart]) {
      const roundTripped = JSON.parse(JSON.stringify(dto));

      expect(roundTripped).toEqual(dto);

      const visit = (value: unknown): void => {
        expect(typeof value).not.toBe("function");
        expect(value instanceof Date).toBe(false);

        if (value && typeof value === "object") {
          Object.values(value).forEach(visit);
        }
      };

      visit(dto);
    }
  });
});
