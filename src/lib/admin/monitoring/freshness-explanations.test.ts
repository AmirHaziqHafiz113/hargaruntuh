import { describe, expect, it } from "vitest";

import { buildFreshnessAlerts, COST_VS_ROUTINE_CHECK_EXPLANATIONS } from "./freshness-explanations";

describe("COST_VS_ROUTINE_CHECK_EXPLANATIONS", () => {
  it("is deterministic hardcoded copy, not AI-generated", () => {
    expect(COST_VS_ROUTINE_CHECK_EXPLANATIONS.length).toBeGreaterThan(0);
    expect(COST_VS_ROUTINE_CHECK_EXPLANATIONS.every((line) => typeof line === "string")).toBe(true);
  });
});

describe("buildFreshnessAlerts (task section 13)", () => {
  it("flags very-stale listings, uncontacted retailer targets, and Shopee manual-refresh backlog", () => {
    const alerts = buildFreshnessAlerts({
      veryStaleCount: 23,
      neverCheckedNotCheckedIn24hCount: 0,
      manualRefreshRequiredCount: 8,
      retailerTargetsNotCheckedIn24h: 5,
      deepSeekCallsToday: null,
      deepSeekCallsPrevious7DayAverage: null,
    });

    expect(alerts).toContain("23 listings stale >72h");
    expect(alerts).toContain("5 retailer targets not checked in 24h");
    expect(alerts).toContain("8 Shopee listings need manual refresh");
  });

  it("produces zero alerts when everything is healthy", () => {
    const alerts = buildFreshnessAlerts({
      veryStaleCount: 0,
      neverCheckedNotCheckedIn24hCount: 0,
      manualRefreshRequiredCount: 0,
      retailerTargetsNotCheckedIn24h: 0,
      deepSeekCallsToday: null,
      deepSeekCallsPrevious7DayAverage: null,
    });

    expect(alerts).toEqual([]);
  });

  it("never claims 'unusual usage' without a real baseline (retailerTargetsNotCheckedIn24h/DeepSeek averages null)", () => {
    const alerts = buildFreshnessAlerts({
      veryStaleCount: 0,
      neverCheckedNotCheckedIn24hCount: 0,
      manualRefreshRequiredCount: 0,
      retailerTargetsNotCheckedIn24h: null,
      deepSeekCallsToday: 40,
      deepSeekCallsPrevious7DayAverage: null,
    });

    expect(alerts.some((alert) => alert.includes("Unusual"))).toBe(false);
  });

  it("flags unusual DeepSeek usage only against a real, non-trivial baseline (deterministic threshold, no anomaly detection)", () => {
    const alerts = buildFreshnessAlerts({
      veryStaleCount: 0,
      neverCheckedNotCheckedIn24hCount: 0,
      manualRefreshRequiredCount: 0,
      retailerTargetsNotCheckedIn24h: 0,
      deepSeekCallsToday: 60,
      deepSeekCallsPrevious7DayAverage: 10,
    });

    expect(alerts.some((alert) => alert.includes("Unusual DeepSeek usage"))).toBe(true);
  });

  it("does not flag unusual usage when today's count is only mildly above baseline", () => {
    const alerts = buildFreshnessAlerts({
      veryStaleCount: 0,
      neverCheckedNotCheckedIn24hCount: 0,
      manualRefreshRequiredCount: 0,
      retailerTargetsNotCheckedIn24h: 0,
      deepSeekCallsToday: 12,
      deepSeekCallsPrevious7DayAverage: 10,
    });

    expect(alerts.some((alert) => alert.includes("Unusual"))).toBe(false);
  });
});
