import { describe, expect, it } from "vitest";

import { attributeAll } from "./attribution/graph";
import { compareWindows, countWindows, windowTotals } from "./baselines/windows";
import { buildFunnel } from "./funnel/funnel";
import { assessConfidence } from "./policies/confidence";
import { click, daysAgo, makeInput, NOW, post, uuid } from "./test-helpers";

describe("funnel", () => {
  const input = makeInput({
    runs: [
      { id: "r1", startedAt: daysAgo(3), dataSource: "shopee", trigger: "scheduled", itemsReceived: 20, itemsProcessed: 18, verified: 10 },
      { id: "r2", startedAt: daysAgo(2), dataSource: "web", trigger: null, itemsReceived: 30, itemsProcessed: 30, verified: null },
      { id: "old", startedAt: daysAgo(60), dataSource: "web", trigger: null, itemsReceived: 999, itemsProcessed: 0, verified: null },
    ],
    funnelCounts: { listingsIngested: 40, dealsActive: 6 },
    posts: [
      post("a", { status: "draft", publishedAt: null, createdAt: daysAgo(5) }),
      post("b", { status: "approved", publishedAt: null, createdAt: daysAgo(5), campaignId: uuid(2) }),
      post("c", { status: "published", createdAt: daysAgo(5), campaignId: uuid(3), publishedAt: daysAgo(4) }),
      post("d", { status: "published", createdAt: daysAgo(5), campaignId: uuid(4), publishedAt: daysAgo(4) }),
      post("e", { status: "cancelled", publishedAt: null, createdAt: daysAgo(5), campaignId: uuid(5) }),
      post("f", { status: "published", createdAt: daysAgo(5), campaignId: uuid(6), publishedAt: null }),
      post("old", { status: "published", createdAt: daysAgo(50), campaignId: uuid(7) }),
    ],
    clicks: [click(1, { campaign: uuid(3), source: "x", dealId: "d1", clickedAt: daysAgo(3) })],
  });
  const funnel = buildFunnel(input, attributeAll(input));
  const stage = (id: string) => funnel.find((entry) => entry.stage === id)!;

  it("counts exactly what the database supports, within the window", () => {
    expect(stage("DISCOVERED").count).toBe(50); // the 60-day-old run is outside the 30-day window
    expect(stage("INGESTED").count).toBe(40);
    expect(stage("VERIFIED").count).toBe(10);
    expect(stage("DEAL_ACTIVATED").count).toBe(6);
    expect(stage("CONTENT_GENERATED").count).toBe(6); // cohort: posts created in the window
    expect(stage("QUEUED").count).toBe(4); // approved + 3 published (incl. the one without a timestamp)
    expect(stage("PUBLISHED").count).toBe(2); // 'published' WITHOUT a timestamp is not counted as published
    expect(stage("CLICKED").count).toBe(1);
  });

  it("an unobservable stage is UNSUPPORTED with a reason — never estimated", () => {
    expect(stage("MARKETING_ELIGIBLE")).toMatchObject({ support: "UNSUPPORTED", count: null });
    expect(stage("MARKETING_ELIGIBLE").warning).toMatch(/does not persist/);
  });

  it("progression rates exist only between comparable post stages; elsewhere they are null with the reason", () => {
    expect(stage("QUEUED")).toMatchObject({ dropOff: 2, progressionRate: 66.7 });
    expect(stage("PUBLISHED")).toMatchObject({ dropOff: 2, progressionRate: 50 });
    expect(stage("CLICKED")).toMatchObject({ dropOff: 1, progressionRate: 50 });
    expect(stage("INGESTED").progressionRate).toBeNull();
    expect(stage("INGESTED").comparableNote).toMatch(/not comparable/);
    expect(stage("VERIFIED").progressionRate).toBeNull();
  });

  it("has no purchase / conversion stage, and flags lower-bound stages", () => {
    expect(funnel.map((entry) => entry.stage)).toEqual(["DISCOVERED", "INGESTED", "VERIFIED", "DEAL_ACTIVATED", "MARKETING_ELIGIBLE", "CONTENT_GENERATED", "QUEUED", "PUBLISHED", "CLICKED"]);
    expect(funnel.some((entry) => /purchase|conversion|revenue|sale/i.test(entry.stage))).toBe(false);
    expect(stage("DEAL_ACTIVATED").warning).toMatch(/Lower bound/);
  });

  it("with nothing published, downstream stages say so", () => {
    const empty = buildFunnel(makeInput(), []);

    expect(empty.find((entry) => entry.stage === "PUBLISHED")!.warning).toMatch(/No post has been published/);
  });
});

describe("windows and baselines", () => {
  it("7 / 30 / 90 day totals count only the right range", () => {
    const stamps = [daysAgo(1), daysAgo(6), daysAgo(8), daysAgo(29), daysAgo(31), daysAgo(89), daysAgo(95)];

    expect(windowTotals(stamps, NOW)).toEqual({ d7: 2, d30: 4, d90: 6 });
  });

  it("recent vs prior counting", () => {
    expect(countWindows([daysAgo(1), daysAgo(2), daysAgo(8), daysAgo(9), daysAgo(10), daysAgo(20)], NOW, 7)).toEqual({ recent: 2, prior: 3 });
  });

  it("small samples never produce a percentage; sufficient samples classify direction", () => {
    expect(compareWindows(5, 2)).toMatchObject({ sufficient: false, pctChange: null, direction: "insufficient" });
    expect(compareWindows(30, 12)).toMatchObject({ sufficient: true, pctChange: 150, direction: "rising" });
    expect(compareWindows(5, 20)).toMatchObject({ sufficient: true, pctChange: -75, direction: "declining" });
    expect(compareWindows(12, 12).direction).toBe("flat");
  });
});

describe("confidence policy (thresholds are explicit and conservative)", () => {
  const base = { sample: 0, entities: 0, distinctDays: 0, consistency: 1, recentShare: 1 };

  it("tiers", () => {
    expect(assessConfidence({ ...base, sample: 19, entities: 5, distinctDays: 5 })).toBe("INSUFFICIENT_DATA");
    expect(assessConfidence({ ...base, sample: 100, entities: 2, distinctDays: 9 })).toBe("INSUFFICIENT_DATA"); // one or two posts are never enough
    expect(assessConfidence({ ...base, sample: 20, entities: 3, distinctDays: 4 })).toBe("EARLY_SIGNAL");
    expect(assessConfidence({ ...base, sample: 60, entities: 6, distinctDays: 8, consistency: 0.5 })).toBe("EARLY_SIGNAL");
    expect(assessConfidence({ ...base, sample: 60, entities: 6, distinctDays: 8, consistency: 0.65 })).toBe("MODERATE_SIGNAL");
    expect(assessConfidence({ ...base, sample: 200, entities: 12, distinctDays: 15, consistency: 0.8, recentShare: 0.5 })).toBe("STRONG_SIGNAL");
    expect(assessConfidence({ ...base, sample: 200, entities: 12, distinctDays: 15, consistency: 0.8, recentShare: 0 })).toBe("MODERATE_SIGNAL");
  });
});
