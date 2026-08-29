import { describe, expect, it } from "vitest";

import { deriveOperationalSourceHealth, type OperationalSourceHealthInput } from "./source-health";

const NOW = new Date("2026-08-28T12:00:00.000Z");

function baseInput(overrides: Partial<OperationalSourceHealthInput> = {}): OperationalSourceHealthInput {
  return {
    isActive: true,
    isConfigured: true,
    latestRunStatus: "succeeded",
    latestRunStartedAt: "2026-08-28T11:00:00.000Z",
    latestRunHeartbeatAt: "2026-08-28T11:50:00.000Z",
    latestRunErrorCount: 0,
    ...overrides,
  };
}

describe("deriveOperationalSourceHealth", () => {
  it("returns inactive when the source is disabled, regardless of run state", () => {
    const input = baseInput({ isActive: false, latestRunStatus: "failed" });

    expect(deriveOperationalSourceHealth(input, NOW)).toBe("inactive");
  });

  it("returns not_configured for an active source the registry reports as unconfigured", () => {
    const input = baseInput({ isConfigured: false });

    expect(deriveOperationalSourceHealth(input, NOW)).toBe("not_configured");
  });

  it("prioritizes inactive over not_configured", () => {
    const input = baseInput({ isActive: false, isConfigured: false });

    expect(deriveOperationalSourceHealth(input, NOW)).toBe("inactive");
  });

  it("returns healthy when active + configured but no run has ever happened", () => {
    const input = baseInput({ latestRunStatus: null, latestRunStartedAt: null });

    expect(deriveOperationalSourceHealth(input, NOW)).toBe("healthy");
  });

  it("returns running for an in-flight run within the staleness threshold", () => {
    const input = baseInput({
      latestRunStatus: "running",
      latestRunStartedAt: "2026-08-28T11:55:00.000Z",
      latestRunHeartbeatAt: "2026-08-28T11:58:00.000Z",
    });

    expect(deriveOperationalSourceHealth(input, NOW)).toBe("running");
  });

  it("returns stale for an in-flight run whose heartbeat is past the threshold", () => {
    const input = baseInput({
      latestRunStatus: "running",
      latestRunStartedAt: "2026-08-28T11:00:00.000Z",
      latestRunHeartbeatAt: "2026-08-28T11:20:00.000Z",
    });

    expect(deriveOperationalSourceHealth(input, NOW)).toBe("stale");
  });

  it("returns stale for a queued run older than the threshold with no heartbeat", () => {
    const input = baseInput({
      latestRunStatus: "queued",
      latestRunStartedAt: "2026-08-28T11:00:00.000Z",
      latestRunHeartbeatAt: null,
    });

    expect(deriveOperationalSourceHealth(input, NOW)).toBe("stale");
  });

  it("returns failed when the latest run's own status is failed", () => {
    const input = baseInput({ latestRunStatus: "failed" });

    expect(deriveOperationalSourceHealth(input, NOW)).toBe("failed");
  });

  it("returns attention for a cancelled latest run", () => {
    const input = baseInput({ latestRunStatus: "cancelled" });

    expect(deriveOperationalSourceHealth(input, NOW)).toBe("attention");
  });

  it("returns attention for a succeeded run that recorded errors", () => {
    const input = baseInput({ latestRunStatus: "succeeded", latestRunErrorCount: 3 });

    expect(deriveOperationalSourceHealth(input, NOW)).toBe("attention");
  });

  it("returns healthy for a succeeded run with zero errors", () => {
    const input = baseInput({ latestRunStatus: "succeeded", latestRunErrorCount: 0 });

    expect(deriveOperationalSourceHealth(input, NOW)).toBe("healthy");
  });

  it("treats a null error count as zero (healthy), not as a missing/attention signal", () => {
    const input = baseInput({ latestRunStatus: "succeeded", latestRunErrorCount: null });

    expect(deriveOperationalSourceHealth(input, NOW)).toBe("healthy");
  });

  it("defaults `now` to the current clock when omitted", () => {
    const input = baseInput({ latestRunStatus: null, latestRunStartedAt: null });

    expect(deriveOperationalSourceHealth(input)).toBe("healthy");
  });
});
