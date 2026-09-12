import { describe, expect, it } from "vitest";

import {
  backoffMsForFailureCount,
  calculateShopeeRefreshPolicy,
  computeInitialNextRefreshAt,
  computeNextRefreshAt,
  FAILURE_BACKOFF_MS,
  HIGH_CLICK_THRESHOLD,
  REFRESH_CADENCE_MS,
} from "./shopee-refresh-policy";

function signals(overrides: Partial<Parameters<typeof calculateShopeeRefreshPolicy>[0]> = {}) {
  return { isEligible: true, hasActiveDeal: false, recentClickCount7d: 0, recentClickCount30d: 0, ...overrides };
}

describe("calculateShopeeRefreshPolicy", () => {
  it("A: an active deal is always P1/ACTIVE_DEAL, regardless of clicks", () => {
    const decision = calculateShopeeRefreshPolicy(signals({ hasActiveDeal: true }));

    expect(decision).toEqual({ priority: "P1", reason: "ACTIVE_DEAL", cadenceMs: REFRESH_CADENCE_MS.P1 });
  });

  it("C: a high-click listing (no active deal) is P1/HIGH_CLICK", () => {
    const decision = calculateShopeeRefreshPolicy(signals({ recentClickCount7d: HIGH_CLICK_THRESHOLD, recentClickCount30d: HIGH_CLICK_THRESHOLD }));

    expect(decision).toEqual({ priority: "P1", reason: "HIGH_CLICK", cadenceMs: REFRESH_CADENCE_MS.P1 });
  });

  it("an active deal always wins over high-click classification (ACTIVE_DEAL evaluated first)", () => {
    const decision = calculateShopeeRefreshPolicy(signals({ hasActiveDeal: true, recentClickCount7d: HIGH_CLICK_THRESHOLD }));

    expect(decision.reason).toBe("ACTIVE_DEAL");
  });

  it("D: a normal active listing with some recent interest (below the high-click bar) is P2/NORMAL_ACTIVE", () => {
    const decision = calculateShopeeRefreshPolicy(signals({ recentClickCount7d: 1, recentClickCount30d: 3 }));

    expect(decision).toEqual({ priority: "P2", reason: "NORMAL_ACTIVE", cadenceMs: REFRESH_CADENCE_MS.P2 });
  });

  it("F: no deal, quiet this week but some interest 8-30 days ago is P3/NO_CURRENT_DEAL", () => {
    const decision = calculateShopeeRefreshPolicy(signals({ recentClickCount7d: 0, recentClickCount30d: 2 }));

    expect(decision).toEqual({ priority: "P3", reason: "NO_CURRENT_DEAL", cadenceMs: REFRESH_CADENCE_MS.P3 });
  });

  it("G: no deal and zero clicks in 30 days is P4/COLD (task section 5's own rule)", () => {
    const decision = calculateShopeeRefreshPolicy(signals({ recentClickCount7d: 0, recentClickCount30d: 0 }));

    expect(decision).toEqual({ priority: "P4", reason: "COLD", cadenceMs: REFRESH_CADENCE_MS.P4 });
  });

  it("never uses AI/DeepSeek/Tavily — purely arithmetic over the given signals (structural: this module has no imports at all)", async () => {
    const source = await import("node:fs/promises").then((fs) => fs.readFile(new URL("./shopee-refresh-policy.ts", import.meta.url), "utf8"));

    expect(source).not.toMatch(/^import /m);
  });
});

describe("computeNextRefreshAt", () => {
  it("adds the decision's cadence to the given lastSeenAt", () => {
    const lastSeenAt = new Date("2026-09-12T12:00:00.000Z");
    const decision = calculateShopeeRefreshPolicy(signals({ hasActiveDeal: true }));

    expect(computeNextRefreshAt(lastSeenAt, decision).toISOString()).toBe("2026-09-12T16:00:00.000Z");
  });
});

describe("computeInitialNextRefreshAt (task section 7: deterministic stagger)", () => {
  it("is stable/reproducible for the same listingId + decision", () => {
    const decision = calculateShopeeRefreshPolicy(signals());
    const now = new Date("2026-09-12T00:00:00.000Z");

    const first = computeInitialNextRefreshAt("listing-a", decision, now);
    const second = computeInitialNextRefreshAt("listing-a", decision, now);

    expect(first.getTime()).toBe(second.getTime());
  });

  it("distributes different listings across the policy window, never all at the exact same instant", () => {
    const decision = calculateShopeeRefreshPolicy(signals());
    const now = new Date("2026-09-12T00:00:00.000Z");

    const offsets = new Set(
      ["listing-1", "listing-2", "listing-3", "listing-4", "listing-5"].map((id) => computeInitialNextRefreshAt(id, decision, now).getTime())
    );

    expect(offsets.size).toBeGreaterThan(1);
  });

  it("never schedules an initial refresh beyond the decision's own cadence window", () => {
    const decision = calculateShopeeRefreshPolicy(signals());
    const now = new Date("2026-09-12T00:00:00.000Z");

    const scheduled = computeInitialNextRefreshAt("some-listing-id", decision, now);

    expect(scheduled.getTime()).toBeLessThan(now.getTime() + decision.cadenceMs);
    expect(scheduled.getTime()).toBeGreaterThanOrEqual(now.getTime());
  });
});

describe("backoffMsForFailureCount (task section 13: deterministic backoff)", () => {
  it("N: 1st/2nd/3rd failure map to +1h/+4h/+24h", () => {
    expect(backoffMsForFailureCount(1)).toBe(FAILURE_BACKOFF_MS[0]);
    expect(backoffMsForFailureCount(2)).toBe(FAILURE_BACKOFF_MS[1]);
    expect(backoffMsForFailureCount(3)).toBe(FAILURE_BACKOFF_MS[2]);
  });

  it("never grows past the last configured backoff, even for very high failure counts", () => {
    expect(backoffMsForFailureCount(50)).toBe(FAILURE_BACKOFF_MS[FAILURE_BACKOFF_MS.length - 1]);
  });
});
