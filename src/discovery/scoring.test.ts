import { describe, expect, it } from "vitest";

import { SCORING } from "./config";
import { computeTargetStats, diversityPenalty, explorationBonus, failurePenalty, performanceScore, rankTargets, recencyPenalty } from "./scoring";
import { ACTIVATED, consumed, daysAgo, EMPTY, NO_EVIDENCE, NOW, OPERATIONAL, outcome, target } from "@/test-support/discovery-fixtures";

const rank = (targets: ReturnType<typeof target>[], selections: ReturnType<typeof consumed>[] = [], clicks = new Map<string, number>()) =>
  rankTargets({ targets, selections, clicksByListing: clicks, now: NOW });

describe("exploration (new / untested / stale targets)", () => {
  it("a never-searched target gets the full exploration bonus, scaled by its weight", () => {
    const fresh = target("ssd", "storage");
    const stats = computeTargetStats(fresh.id, [], new Map(), NOW);

    expect(explorationBonus(fresh, stats)).toBeCloseTo(SCORING.EXPLORATION_SCALE, 5);
    expect(explorationBonus({ ...fresh, explorationWeight: 2 }, stats)).toBeCloseTo(SCORING.EXPLORATION_SCALE * 2, 5);
    expect(explorationBonus({ ...fresh, explorationWeight: 0 }, stats)).toBe(0);
  });

  it("a NEW target outranks an equally-prioritised target that was searched yesterday", () => {
    const old = target("power bank", "power_charging");
    const fresh = target("ssd", "storage");
    const ranked = rank([old, fresh], [consumed(old, 1)]);

    expect(ranked[0].target.keyword).toBe("ssd");
  });

  it("exploration decays as evidence accumulates and recovers as a target goes stale", () => {
    const t = target("fan", "home_appliances");
    const few = computeTargetStats(t.id, [consumed(t, 40)], new Map(), NOW);
    const many = computeTargetStats(t.id, [40, 41, 42, 43, 44, 45, 46, 47].map((d) => consumed(t, d)), new Map(), NOW);

    expect(explorationBonus(t, many)).toBeLessThan(explorationBonus(t, few));
    expect(explorationBonus(t, computeTargetStats(t.id, [consumed(t, 1)], new Map(), NOW))).toBeLessThan(explorationBonus(t, few));
  });
});

describe("recency (cooldown) penalty", () => {
  it("penalises a target searched yesterday more than one searched 6 days ago, and not at all after the cooldown", () => {
    const t = target("power bank", "power_charging");
    const penaltyAt = (d: number) => recencyPenalty(computeTargetStats(t.id, [consumed(t, d)], new Map(), NOW));

    expect(penaltyAt(1)).toBeGreaterThan(penaltyAt(6));
    expect(penaltyAt(6)).toBeGreaterThan(SCORING.RECENT_FREQUENCY_PENALTY);
    expect(penaltyAt(SCORING.COOLDOWN_DAYS + 0.5)).toBe(SCORING.RECENT_FREQUENCY_PENALTY); // only the frequency term remains
    expect(recencyPenalty(computeTargetStats(t.id, [], new Map(), NOW))).toBe(0);
  });

  it("'power bank' x4 in a row is prevented: a repeatedly-searched mediocre target loses to alternatives", () => {
    const pb = target("power bank", "power_charging");
    const alt = target("earbuds", "audio");
    const history = [1, 2, 3, 4].map((d) => consumed(pb, d, outcome()));

    expect(rank([pb, alt], history)[0].target.keyword).toBe("earbuds");
  });
});

describe("exploitation (performance)", () => {
  const proven = target("air fryer", "home_appliances");
  const meh = target("fan", "home_appliances", { id: "t-fan" });

  it("a target that keeps producing activated deals gains weight over an untested-but-equal one once cooled down", () => {
    const history = [20, 27, 34].map((d) => consumed(proven, d, ACTIVATED));
    const stats = computeTargetStats(proven.id, history, new Map(), NOW);
    const baseline = computeTargetStats(meh.id, [], new Map(), NOW);

    expect(performanceScore(stats)).toBeGreaterThan(performanceScore(baseline));
  });

  it("successful target can outrank a never-searched one (exploitation beats exploration when the evidence is strong)", () => {
    const history = [10, 17, 24, 31, 38, 45].map((d) => consumed(proven, d, ACTIVATED));
    // The last week went to seven OTHER categories, so no diversity penalty applies to the proven target.
    const lastWeek = ["audio", "gaming", "sports", "kitchen", "footwear", "wearables", "storage_x"].map((category, i) => consumed(target(`filler ${i}`, category), i + 1));
    const ranked = rank([proven, target("ssd", "storage")], [...history, ...lastWeek]);

    expect(ranked[0].target.keyword).toBe("air fryer");
  });

  it("a single bad run does not bury a target (smoothing + small-sample guard)", () => {
    const stats = computeTargetStats(meh.id, [consumed(meh, 20, EMPTY)], new Map(), NOW);

    expect(failurePenalty(stats)).toBe(0);
    expect(performanceScore(stats)).toBeGreaterThan(performanceScore(computeTargetStats(meh.id, [], new Map(), NOW)) - 0.1);
  });

  it("a target that repeatedly produces nothing usable loses weight", () => {
    const bad = target("random cable", "power_charging");
    const history = [15, 22, 29, 36, 43, 50].map((d) => consumed(bad, d, EMPTY));
    const stats = computeTargetStats(bad.id, history, new Map(), NOW);
    const fresh = computeTargetStats(bad.id, [], new Map(), NOW);

    expect(failurePenalty(stats)).toBeGreaterThan(5);
    expect(performanceScore(stats)).toBeLessThan(performanceScore(fresh));
  });

  it("…but exploration keeps it revisitable: the same barren target regains rank once it has gone long unsearched", () => {
    const bad = target("random cable", "power_charging");
    const history = [60, 67, 74, 81].map((d) => consumed(bad, d, EMPTY));
    const stats = computeTargetStats(bad.id, history, new Map(), NOW);

    expect(explorationBonus(bad, stats)).toBeGreaterThan(SCORING.EXPLORATION_SCALE * 0.3);
  });
});

describe("how outcomes are interpreted", () => {
  const t = target("monitor", "computing");
  const stats = (...outcomes: ReturnType<typeof outcome>[]) => computeTargetStats(t.id, outcomes.map((o, i) => consumed(t, 20 + i * 5, o)), new Map(), NOW);

  it("insufficient_market_evidence is a coverage problem: only a small penalty, far below a barren target's", () => {
    const noEvidence = stats(NO_EVIDENCE, NO_EVIDENCE, NO_EVIDENCE, NO_EVIDENCE);
    const barren = stats(EMPTY, EMPTY, EMPTY, EMPTY);

    expect(failurePenalty(noEvidence)).toBeLessThanOrEqual(SCORING.EVIDENCE_COVERAGE_PENALTY);
    expect(failurePenalty(noEvidence)).toBeLessThan(failurePenalty(barren));
  });

  it("operational outcomes (deferred budget / AI unavailable / failed) neither reward nor punish the target", () => {
    const before = stats();
    const after = stats(OPERATIONAL, OPERATIONAL, OPERATIONAL, OPERATIONAL, OPERATIONAL);

    expect(after.evaluatedSearches).toBe(0);
    expect(failurePenalty(after)).toBe(0);
    expect(performanceScore(after)).toBe(performanceScore(before));
    expect(after.operationalOutcomes).toBe(5);
  });

  it("weak_or_rejected is a modest negative relative to activated", () => {
    expect(performanceScore(stats(ACTIVATED))).toBeGreaterThan(performanceScore(stats(outcome())));
  });

  it("deal quality: higher average deal score on activated deals raises performance", () => {
    const high = stats(outcome({ ...ACTIVATED, dealScores: [95] }));
    const low = stats(outcome({ ...ACTIVATED, dealScores: [55] }));

    expect(performanceScore(high)).toBeGreaterThan(performanceScore(low));
  });
});

describe("affiliate clicks (interest signal only)", () => {
  const t = target("earbuds", "audio");
  const selection = consumed(t, 20, outcome({ listingIds: ["l1", "l2"], persisted: 2 }));

  it("recent clicks on a target's listings raise its performance", () => {
    const none = computeTargetStats(t.id, [selection], new Map(), NOW);
    const clicked = computeTargetStats(t.id, [selection], new Map([["l1", 6], ["l2", 3]]), NOW);

    expect(clicked.clicks).toBe(9);
    expect(performanceScore(clicked)).toBeGreaterThan(performanceScore(none));
  });

  it("one viral listing cannot dominate: clicks per listing are capped", () => {
    const viral = computeTargetStats(t.id, [selection], new Map([["l1", 100000]]), NOW);

    expect(viral.clicks).toBe(SCORING.CLICK_CAP_PER_LISTING);
  });

  it("engagement saturates — it can never outweigh its configured share of performance", () => {
    const huge = computeTargetStats(t.id, [selection], new Map([["l1", 20], ["l2", 20]]), NOW);

    expect(performanceScore(huge)).toBeLessThan(1);
    expect(SCORING.PERFORMANCE_WEIGHTS.engagement).toBeLessThanOrEqual(0.25);
  });
});

describe("category diversity", () => {
  it("penalises a category that dominated the last selections and the immediately-previous one extra", () => {
    expect(diversityPenalty("power_charging", ["audio", "power_charging", "power_charging"])).toBe(2 * SCORING.DIVERSITY_PENALTY_PER_REPEAT);
    expect(diversityPenalty("power_charging", ["power_charging", "audio"])).toBe(SCORING.DIVERSITY_PENALTY_PER_REPEAT + SCORING.DIVERSITY_LAST_CATEGORY_EXTRA);
    expect(diversityPenalty("gaming", ["power_charging", "audio"])).toBe(0);
  });

  it("is capped", () => {
    expect(diversityPenalty("a", Array(7).fill("a"))).toBe(SCORING.DIVERSITY_MAX_PENALTY + SCORING.DIVERSITY_LAST_CATEGORY_EXTRA);
  });

  it("power bank → charger → usb-c cable is not followed by another power-charging pick while equally useful targets exist elsewhere", () => {
    const pb = target("power bank", "power_charging");
    const charger = target("usb c charger", "power_charging");
    const cable = target("usb c cable", "power_charging");
    const another = target("usb c hub", "power_charging");
    const elsewhere = target("blender", "kitchen");
    const history = [consumed(cable, 9), consumed(charger, 10), consumed(pb, 11)];

    expect(rank([pb, charger, cable, another, elsewhere], history)[0].target.keyword).toBe("blender");
  });
});

describe("selection rules", () => {
  it("disabled targets never appear in the ranking", () => {
    const ranked = rank([target("ssd", "storage", { enabled: false }), target("fan", "home_appliances")]);

    expect(ranked.map((entry) => entry.target.keyword)).toEqual(["fan"]);
  });

  it("is fully deterministic and breaks ties on longest-unsearched, then keyword", () => {
    const a = target("alpha", "x1");
    const b = target("beta", "x2");

    expect(rank([b, a]).map((entry) => entry.target.keyword)).toEqual(["alpha", "beta"]);
    expect(rank([a, b])).toEqual(rank([a, b]));
  });

  it("priority is an opportunity lever", () => {
    const low = target("low", "c1", { priority: 0 });
    const high = target("high", "c2", { priority: 100 });

    expect(rank([low, high])[0].target.keyword).toBe("high");
  });

  it("only CONSUMED selections inside the history window count toward stats", () => {
    const t = target("fan", "home_appliances");
    const old = consumed(t, SCORING.HISTORY_DAYS + 5);
    const planned = { ...consumed(t, 1), status: "planned" as const };

    expect(computeTargetStats(t.id, [old, planned], new Map(), NOW).searches).toBe(0);
  });

  it("recordedAt helper sanity", () => {
    expect(daysAgo(1)).toBe("2026-10-14T00:00:00.000Z");
  });
});

describe("price-intelligence verifiability (evidence coverage) as a learning signal", () => {
  const verifiable = (covered: number, candidates: number, extra: Partial<NonNullable<ReturnType<typeof outcome>["intelligence"]>> = {}) =>
    outcome({ result: "insufficient_market_evidence", weakOrRejected: 0, insufficientMarketEvidence: 1, intelligence: { candidates, covered, highConfidence: 0, historicalLow: 0, ...extra } });

  it("a target whose products Cheapskit can verify scores higher than one it cannot, all else equal", () => {
    const good = target("air fryer", "home_appliances");
    const poor = target("random gadget", "misc");
    const goodStats = computeTargetStats(good.id, [18, 25, 32, 39].map((d) => consumed(good, d, verifiable(1, 1))), new Map(), NOW);
    const poorStats = computeTargetStats(poor.id, [18, 25, 32, 39].map((d) => consumed(poor, d, verifiable(0, 1))), new Map(), NOW);

    expect(goodStats.intelligenceCovered).toBe(4);
    expect(performanceScore(goodStats)).toBeGreaterThan(performanceScore(poorStats));
  });

  it("coverage failures are NOT treated as product-demand failures: they never trigger the barren-target failure penalty (only the small coverage one)", () => {
    const t = target("monitor", "computing");
    const stats = computeTargetStats(t.id, [18, 25, 32, 39, 46].map((d) => consumed(t, d, verifiable(0, 1))), new Map(), NOW);

    expect(stats.emptySearches).toBe(0);
    expect(failurePenalty(stats)).toBeLessThanOrEqual(SCORING.EVIDENCE_COVERAGE_PENALTY);
  });

  it("HIGH-confidence deals and historical lows add (a little) to verifiability", () => {
    const t = target("ssd", "storage");
    const plain = computeTargetStats(t.id, [20, 27, 34].map((d) => consumed(t, d, verifiable(1, 1))), new Map(), NOW);
    const strong = computeTargetStats(t.id, [20, 27, 34].map((d) => consumed(t, d, verifiable(1, 1, { highConfidence: 1, historicalLow: 1 }))), new Map(), NOW);

    expect(performanceScore(strong)).toBeGreaterThan(performanceScore(plain));
  });

  it("small samples are shrunk toward the prior: one covered candidate does not make a target a star", () => {
    const t = target("fan", "home_appliances");
    const one = computeTargetStats(t.id, [consumed(t, 20, verifiable(1, 1))], new Map(), NOW);
    const none = computeTargetStats(t.id, [], new Map(), NOW);

    expect(performanceScore(one) - performanceScore(none)).toBeLessThan(0.1);
  });
});
