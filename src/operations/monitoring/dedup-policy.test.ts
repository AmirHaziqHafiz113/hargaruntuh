import { describe, expect, it } from "vitest";

import { dedupStrategyFor, shouldSkipRecording } from "./dedup-policy";

describe("dedupStrategyFor", () => {
  it("uses once_per_run for source_import_failed", () => {
    expect(dedupStrategyFor("source_import_failed")).toEqual({ kind: "once_per_run" });
  });

  it("uses once_per_run for source_import_stuck", () => {
    expect(dedupStrategyFor("source_import_stuck")).toEqual({ kind: "once_per_run" });
  });

  it("uses once_per_run for deal_evaluation_failed", () => {
    expect(dedupStrategyFor("deal_evaluation_failed")).toEqual({ kind: "once_per_run" });
  });

  it("uses a per-source cooldown for source_not_configured", () => {
    const strategy = dedupStrategyFor("source_not_configured");

    expect(strategy.kind).toBe("cooldown");
    if (strategy.kind === "cooldown") {
      expect(strategy.scope).toBe("source");
      expect(strategy.cooldownMs).toBeGreaterThan(0);
    }
  });

  it("uses a per-source cooldown for retailer_discovery_failed", () => {
    const strategy = dedupStrategyFor("retailer_discovery_failed");

    expect(strategy.kind).toBe("cooldown");
    if (strategy.kind === "cooldown") {
      expect(strategy.scope).toBe("source");
      expect(strategy.cooldownMs).toBeGreaterThan(0);
    }
  });

  it("uses a global cooldown for scheduler_tick_failed", () => {
    const strategy = dedupStrategyFor("scheduler_tick_failed");

    expect(strategy.kind).toBe("cooldown");
    if (strategy.kind === "cooldown") {
      expect(strategy.scope).toBe("global");
    }
  });

  it("uses a global cooldown for social_candidate_generation_failed", () => {
    const strategy = dedupStrategyFor("social_candidate_generation_failed");

    expect(strategy.kind).toBe("cooldown");
    if (strategy.kind === "cooldown") {
      expect(strategy.scope).toBe("global");
      expect(strategy.cooldownMs).toBeGreaterThan(0);
    }
  });

  it("always records source_recovered — each recovery is its own event", () => {
    expect(dedupStrategyFor("source_recovered")).toEqual({ kind: "always" });
  });

  it("always records social_publishing_recovered — each recovery is its own event", () => {
    expect(dedupStrategyFor("social_publishing_recovered")).toEqual({ kind: "always" });
  });

  it("always records the future social/notification event types", () => {
    expect(dedupStrategyFor("social_publish_failed")).toEqual({ kind: "always" });
    expect(dedupStrategyFor("notification_delivery_failed")).toEqual({ kind: "always" });
  });
});

describe("shouldSkipRecording", () => {
  it("never skips an 'always' strategy, regardless of an existing match", () => {
    expect(shouldSkipRecording({ kind: "always" }, true)).toBe(false);
    expect(shouldSkipRecording({ kind: "always" }, false)).toBe(false);
  });

  it("skips a 'once_per_run' strategy exactly when a match was found", () => {
    expect(shouldSkipRecording({ kind: "once_per_run" }, true)).toBe(true);
    expect(shouldSkipRecording({ kind: "once_per_run" }, false)).toBe(false);
  });

  it("skips a 'cooldown' strategy exactly when a recent match was found", () => {
    const strategy = { kind: "cooldown" as const, scope: "global" as const, cooldownMs: 1000 };

    expect(shouldSkipRecording(strategy, true)).toBe(true);
    expect(shouldSkipRecording(strategy, false)).toBe(false);
  });
});
