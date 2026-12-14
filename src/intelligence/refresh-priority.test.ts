import { describe, expect, it } from "vitest";

import { REFRESH } from "./config";
import { chooseRefreshCandidates, decideRefresh, interestOf, type RefreshCandidate } from "./refresh-priority";
import { daysAgo, NOW } from "./test-helpers";

const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const candidate = (overrides: Partial<RefreshCandidate> = {}): RefreshCandidate => ({
  productId: "p1",
  hasActiveDeal: false,
  matchesPlannedTarget: false,
  clicks30d: 0,
  discoveredAt: null,
  lastObservationAt: null,
  lastAttemptAt: null,
  consecutiveFailures: 0,
  ...overrides,
});

describe("refresh policy", () => {
  it("interest ranking: active deal > planned target > high clicks > recently discovered > default", () => {
    expect(interestOf(candidate({ hasActiveDeal: true, matchesPlannedTarget: true }), NOW)).toBe("active_deal");
    expect(interestOf(candidate({ matchesPlannedTarget: true, clicks30d: 50 }), NOW)).toBe("planned_target");
    expect(interestOf(candidate({ clicks30d: REFRESH.HIGH_CLICK_THRESHOLD }), NOW)).toBe("high_click");
    expect(interestOf(candidate({ discoveredAt: daysAgo(2) }), NOW)).toBe("recently_discovered");
    expect(interestOf(candidate({ discoveredAt: daysAgo(40) }), NOW)).toBe("default");
  });

  it("a never-observed product is due; fresh evidence is not (TTL depends on interest)", () => {
    expect(decideRefresh(candidate(), NOW).due).toBe(true);
    expect(decideRefresh(candidate({ lastObservationAt: hoursAgo(2) }), NOW).due).toBe(false);
    expect(decideRefresh(candidate({ hasActiveDeal: true, lastObservationAt: hoursAgo(30) }), NOW).due).toBe(true); // 24h TTL for an active deal
    expect(decideRefresh(candidate({ lastObservationAt: hoursAgo(30) }), NOW).due).toBe(false); // 7d TTL by default
  });

  it("backs off after failures: no immediate retry, a longer wait after repeated failures", () => {
    expect(decideRefresh(candidate({ consecutiveFailures: 1, lastAttemptAt: hoursAgo(1) }), NOW)).toMatchObject({ due: false, reason: expect.stringMatching(/back/) });
    expect(decideRefresh(candidate({ consecutiveFailures: 1, lastAttemptAt: hoursAgo(7) }), NOW).due).toBe(true);
    expect(decideRefresh(candidate({ consecutiveFailures: 3, lastAttemptAt: hoursAgo(30) }), NOW).due).toBe(false);
  });

  it("chooses the highest-priority due products, deterministically, up to the limit", () => {
    const chosen = chooseRefreshCandidates(
      [candidate({ productId: "default" }), candidate({ productId: "deal", hasActiveDeal: true }), candidate({ productId: "planned", matchesPlannedTarget: true }), candidate({ productId: "fresh", hasActiveDeal: true, lastObservationAt: hoursAgo(1) })],
      NOW,
      2
    );

    expect(chosen.map((decision) => decision.productId)).toEqual(["deal", "planned"]);
  });
});
