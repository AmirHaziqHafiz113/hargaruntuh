import { describe, expect, it } from "vitest";

import {
  buildTrendBuckets,
  granularityForPreset,
  resolveAnalyticsDateRange,
  startOfTodayInMalaysia,
} from "./date-range";

describe("startOfTodayInMalaysia", () => {
  it("returns MYT midnight as the equivalent UTC instant", () => {
    // 2026-08-27T10:00:00Z is 2026-08-27T18:00:00 MYT (UTC+8) -> midnight MYT
    // that day is 2026-08-27T00:00:00 MYT == 2026-08-26T16:00:00Z.
    const now = new Date("2026-08-27T10:00:00.000Z");

    expect(startOfTodayInMalaysia(now).toISOString()).toBe("2026-08-26T16:00:00.000Z");
  });

  it("handles a moment just before MYT midnight rollover, staying on the previous MYT day", () => {
    // 2026-08-26T15:59:59Z is 2026-08-26T23:59:59 MYT — still the 26th in MYT.
    const now = new Date("2026-08-26T15:59:59.000Z");

    expect(startOfTodayInMalaysia(now).toISOString()).toBe("2026-08-25T16:00:00.000Z");
  });

  it("handles a moment exactly at MYT midnight rollover, advancing to the new MYT day", () => {
    // 2026-08-26T16:00:00Z is exactly 2026-08-27T00:00:00 MYT.
    const now = new Date("2026-08-26T16:00:00.000Z");

    expect(startOfTodayInMalaysia(now).toISOString()).toBe("2026-08-26T16:00:00.000Z");
  });
});

describe("resolveAnalyticsDateRange — presets", () => {
  const now = new Date("2026-08-27T10:00:00.000Z");

  it("today uses the MYT calendar-day boundary through now", () => {
    const result = resolveAnalyticsDateRange("today", {}, now);

    expect(result.preset).toBe("today");
    expect(result.range).toEqual({ start: "2026-08-26T16:00:00.000Z", end: now.toISOString() });
  });

  it("7d is a rolling 168-hour window ending now, not calendar-aligned", () => {
    const result = resolveAnalyticsDateRange("7d", {}, now);

    expect(result.range.end).toBe(now.toISOString());
    expect(new Date(result.range.start).getTime()).toBe(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  });

  it("30d and 90d are the same rolling-window shape, scaled", () => {
    const r30 = resolveAnalyticsDateRange("30d", {}, now);
    const r90 = resolveAnalyticsDateRange("90d", {}, now);

    expect(new Date(r30.range.start).getTime()).toBe(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    expect(new Date(r90.range.start).getTime()).toBe(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  });
});

describe("resolveAnalyticsDateRange — custom range", () => {
  const now = new Date("2026-08-27T10:00:00.000Z");

  it("resolves a valid custom range spanning full MYT calendar days", () => {
    const result = resolveAnalyticsDateRange("custom", { from: "2026-08-01", to: "2026-08-05" }, now);

    expect(result.preset).toBe("custom");
    expect(result.customFrom).toBe("2026-08-01");
    expect(result.customTo).toBe("2026-08-05");
    expect(result.range.start).toBe("2026-07-31T16:00:00.000Z");
    expect(result.range.end).toBe("2026-08-05T16:00:00.000Z");
  });

  it("clamps a custom range whose end is in the future down to now", () => {
    const result = resolveAnalyticsDateRange("custom", { from: "2026-08-20", to: "2026-09-30" }, now);

    expect(result.preset).toBe("custom");
    expect(result.range.end).toBe(now.toISOString());
  });

  it("falls back to 30d when from/to is missing", () => {
    const result = resolveAnalyticsDateRange("custom", { from: "2026-08-01" }, now);

    expect(result.preset).toBe("30d");
  });

  it("falls back to 30d for unparseable dates", () => {
    const result = resolveAnalyticsDateRange("custom", { from: "not-a-date", to: "2026-08-05" }, now);

    expect(result.preset).toBe("30d");
  });

  it("falls back to 30d when from is after to", () => {
    const result = resolveAnalyticsDateRange("custom", { from: "2026-08-10", to: "2026-08-01" }, now);

    expect(result.preset).toBe("30d");
  });

  it("falls back to 30d when from is in the future", () => {
    const result = resolveAnalyticsDateRange("custom", { from: "2026-09-01", to: "2026-09-05" }, now);

    expect(result.preset).toBe("30d");
  });

  it("falls back to 30d when the span exceeds the max allowed range", () => {
    const result = resolveAnalyticsDateRange("custom", { from: "2020-01-01", to: "2026-08-27" }, now);

    expect(result.preset).toBe("30d");
  });

  it("never throws for garbage input", () => {
    expect(() => resolveAnalyticsDateRange("custom", { from: "🎉", to: "💥" }, now)).not.toThrow();
  });
});

describe("granularityForPreset", () => {
  it("is hourly only for today", () => {
    expect(granularityForPreset("today")).toBe("hour");
  });

  it("is daily for every other preset", () => {
    expect(granularityForPreset("7d")).toBe("day");
    expect(granularityForPreset("30d")).toBe("day");
    expect(granularityForPreset("90d")).toBe("day");
    expect(granularityForPreset("custom")).toBe("day");
  });
});

describe("buildTrendBuckets", () => {
  it("produces one bucket per MYT day for a daily range, all zero when there are no clicks", () => {
    const range = { start: "2026-08-24T16:00:00.000Z", end: "2026-08-27T16:00:00.000Z" }; // 3 MYT days
    const buckets = buildTrendBuckets([], range, "day");

    expect(buckets).toHaveLength(3);
    expect(buckets.every((bucket) => bucket.count === 0)).toBe(true);
    expect(buckets[0].bucketStart).toBe("2026-08-24T16:00:00.000Z");
  });

  it("counts a click into the correct MYT day bucket", () => {
    const range = { start: "2026-08-24T16:00:00.000Z", end: "2026-08-27T16:00:00.000Z" };
    // 2026-08-26T01:00:00Z is 2026-08-26T09:00 MYT -> the middle bucket.
    const buckets = buildTrendBuckets(["2026-08-26T01:00:00.000Z"], range, "day");

    expect(buckets[1].count).toBe(1);
    expect(buckets[0].count).toBe(0);
    expect(buckets[2].count).toBe(0);
  });

  it("produces gap-free hourly buckets for a today-shaped range", () => {
    const range = { start: "2026-08-26T16:00:00.000Z", end: "2026-08-27T10:00:00.000Z" }; // 18 hours
    const buckets = buildTrendBuckets([], range, "hour");

    expect(buckets).toHaveLength(18);
  });

  it("ignores a click outside the given range rather than throwing or miscounting", () => {
    const range = { start: "2026-08-26T16:00:00.000Z", end: "2026-08-27T16:00:00.000Z" };
    const buckets = buildTrendBuckets(["2020-01-01T00:00:00.000Z"], range, "day");

    expect(buckets.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(0);
  });

  it("caps the bucket count defensively for a pathologically large span", () => {
    const range = { start: "2000-01-01T00:00:00.000Z", end: "2026-08-27T00:00:00.000Z" };
    const buckets = buildTrendBuckets([], range, "hour");

    expect(buckets.length).toBeLessThanOrEqual(800);
  });
});
