import { describe, expect, it } from "vitest";

import { HISTORY } from "./config";
import { computeHistoryStats, isMeaningfulHistory, median } from "./history";
import { dailySeries, daysAgo, NOW, points } from "./test-helpers";

describe("insufficient history is never dressed up as a trend", () => {
  it("no observations", () => {
    const stats = computeHistoryStats([], 100, NOW);

    expect(stats.quality).toBe("insufficient");
    expect(stats.sampleCount).toBe(0);
    expect(stats.windows).toEqual({});
    expect(stats.position).toBe("insufficient_history");
  });

  it("ONE snapshot != a 90-day median: no window statistics, insufficient, no position", () => {
    const stats = computeHistoryStats(points([0, 100]), 100, NOW);

    expect(stats.quality).toBe("insufficient");
    expect(stats.windows[90]).toBeUndefined();
    expect(stats.windows[30]).toBeUndefined();
    expect(stats.pctBelowMedian).toEqual({});
    expect(stats.position).toBe("insufficient_history");
    expect(isMeaningfulHistory(stats)).toBe(false);
    expect(stats.qualityReasons.join(" ")).toMatch(/observation/);
  });

  it("two snapshots on two days are still not a trend (limited at best, no windows)", () => {
    const stats = computeHistoryStats(points([2, 120], [0, 100]), 100, NOW);

    expect(stats.quality).not.toBe("meaningful");
    expect(Object.keys(stats.windows)).toHaveLength(0);
  });

  it("many observations squeezed into a few days do not satisfy the distinct-days/span requirements", () => {
    const burst = Array.from({ length: 12 }, (_, i) => ({ price: 100 + i, observedAt: new Date(NOW.getTime() - i * 3_600_000).toISOString() }));
    const stats = computeHistoryStats(burst, 100, NOW);

    expect(stats.sampleCount).toBe(12);
    expect(stats.quality).not.toBe("meaningful");
  });

  it("ignores junk (non-positive, non-finite, bad dates, future-dated rows)", () => {
    const stats = computeHistoryStats([{ price: 0, observedAt: daysAgo(1) }, { price: Number.NaN, observedAt: daysAgo(2) }, { price: 50, observedAt: "garbage" }, { price: 60, observedAt: "2030-01-01T00:00:00.000Z" }], 100, NOW);

    expect(stats.sampleCount).toBe(0);
  });
});

describe("meaningful history", () => {
  const series = dailySeries(60, (d) => (d > 5 ? 300 : 300 - 5));

  it("a 60-day steady series is meaningful and yields 7/30/60 statistics (90 absent: the history does not cover half of 90 days… it does at 60>45)", () => {
    const stats = computeHistoryStats(series, 295, NOW);

    expect(stats.quality).toBe("meaningful");
    expect(isMeaningfulHistory(stats)).toBe(true);
    expect(stats.sampleCount).toBe(60);
    expect(stats.distinctDays).toBe(60);
    expect(stats.spanDays).toBe(59);
    expect(stats.windows[30]?.median).toBeDefined();
    expect(stats.windows[60]?.sampleCount).toBeGreaterThan(50);
    expect(stats.windows[90]?.sampleCount).toBe(60);
  });

  it("computes 30/60/90-day medians and lows separately", () => {
    // 90 days: oldest 30 days at 500, the middle 30 at 400, the most recent 30 at 300
    const long = dailySeries(91, (d) => (d >= 60 ? 500 : d >= 30 ? 400 : 300));
    const stats = computeHistoryStats(long, 300, NOW);

    expect(stats.windows[30]?.median).toBe(300);
    expect(stats.windows[60]?.median).toBe(400);
    expect(stats.windows[90]?.median).toBe(400);
    expect(stats.windows[90]?.low).toBe(300);
    expect(stats.windows[90]?.high).toBe(500);
    expect(stats.pctBelowMedian[30]).toBe(0);
    expect(stats.pctBelowMedian[60]).toBe(25);
    expect(stats.pctBelowMedian[90]).toBe(25);
  });

  it("a window the history does not actually cover is ABSENT, not extrapolated", () => {
    const stats = computeHistoryStats(dailySeries(20, () => 100), 100, NOW);

    expect(stats.windows[7]).toBeDefined();
    expect(stats.windows[30]).toBeDefined(); // 20 days covers > half of 30
    expect(stats.windows[60]).toBeUndefined(); // 20 < 30
    expect(stats.windows[90]).toBeUndefined();
  });

  it("detects a new historical low, a new 90-day low and the all-time observed low/high", () => {
    const stats = computeHistoryStats(dailySeries(100, (d) => (d === 0 ? 199 : 250 + (d % 7))), 199, NOW);

    expect(stats.position).toBe("new_historical_low");
    expect(stats.previousLow).toBe(250);
    expect(stats.allTimeLow).toBe(199);
    expect(stats.allTimeHigh).toBe(256);
    expect(stats.pctVsPreviousLow).toBeLessThan(0);
    expect(stats.previousObservedPrice).toBe(251);
  });

  it("a price that merely MATCHES the previous low is 'near', never a new low", () => {
    const stats = computeHistoryStats(dailySeries(100, (d) => (d === 0 ? 250 : 250 + (d % 7))), 250, NOW);

    expect(stats.position).toBe("near_90d_low");
  });

  it("a flat current-price run is not treated as new lows against itself (the run is excluded from 'previous')", () => {
    const flat = dailySeries(80, (d) => (d < 10 ? 199 : 260));
    const stats = computeHistoryStats(flat, 199, NOW);

    expect(stats.previousLow).toBe(260);
    expect(stats.position).toBe("new_historical_low");
  });

  it("labels normal, below-median and above-typical positions", () => {
    const spread = dailySeries(60, (d) => 300 + (d % 3) * 30); // 300 / 330 / 360, median 330

    expect(computeHistoryStats(spread, 330, NOW).position).toBe("normal_price");
    expect(computeHistoryStats(spread, 400, NOW).position).toBe("above_typical_price");
    expect(computeHistoryStats(spread, 312, NOW).position).toBe("below_90d_median");
  });

  it("'new historical low' is NOT claimed on thin history", () => {
    const stats = computeHistoryStats(dailySeries(8, (d) => (d === 0 ? 50 : 100)), 50, NOW);

    expect(stats.position).not.toBe("new_historical_low");
    expect(stats.position).not.toBe("new_90d_low");
  });
});

describe("stale and erratic history", () => {
  it("a long history whose last observation is old is 'stale' — shown, never evidence", () => {
    const old = dailySeries(60, () => 300).map((p) => ({ ...p, observedAt: new Date(Date.parse(p.observedAt) - 20 * 86_400_000).toISOString() }));
    const stats = computeHistoryStats(old, 300, NOW);

    expect(stats.quality).toBe("stale");
    expect(isMeaningfulHistory(stats)).toBe(false);
  });

  it("volatility: a wildly swinging price is flagged erratic", () => {
    const wild = dailySeries(60, (d) => (d % 2 === 0 ? 100 : 400));
    const calm = dailySeries(60, (d) => 300 + (d % 2));

    expect(computeHistoryStats(wild, 100, NOW).erratic).toBe(true);
    expect(computeHistoryStats(calm, 300, NOW).erratic).toBe(false);
    expect(computeHistoryStats(calm, 300, NOW).volatilityRatio).toBeLessThan(HISTORY.ERRATIC_RANGE_RATIO);
  });

  it("median helper", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });
});
