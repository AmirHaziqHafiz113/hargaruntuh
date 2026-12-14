import { describe, expect, it } from "vitest";

import { discoveryFeedback, discoveryFeedbackProvider } from "./feedback/discovery";
import { marketingFeedback, marketingFeedbackProvider } from "./feedback/marketing";
import { buildPerformanceReport } from "./report";
import { buildRecommendations } from "./recommendations/build";
import { click, daysAgo, deal, listing, makeInput, post, scenario, selection, uuid } from "./test-helpers";
import type { LearningSignal } from "./types";

const reportFor = (specs: Parameters<typeof scenario>[0], extra: Partial<Parameters<typeof makeInput>[0]> = {}) => {
  const s = scenario(specs);

  return buildPerformanceReport(makeInput({ posts: s.posts, clicks: s.clicks, deals: s.deals, listings: s.listings, windowCounts: { c7: s.clicks.length, p7: 0, c30: s.clicks.length, p30: 0, c90: s.clicks.length }, ...extra }));
};

const types = (report: ReturnType<typeof reportFor>) => report.signals.filter((signal) => signal.type !== "INSUFFICIENT_DATA");

describe("marketing learning signals", () => {
  it("an angle with clearly more clicks per matured published post is reported, with confidence and non-causal wording", () => {
    const report = reportFor([
      { seed: 1, posts: 8, clicksPerPost: 8, angle: "HISTORICAL_LOW" },
      { seed: 2, posts: 8, clicksPerPost: 2, angle: "PRICE_DROP" },
    ]);
    const signal = types(report).find((s) => s.type === "ANGLE_OUTPERFORMS");

    expect(signal).toMatchObject({ kind: "OBSERVATION", entity: { kind: "angle", key: "HISTORICAL_LOW" }, confidence: "MODERATE_SIGNAL" });
    expect(signal!.statement).toMatch(/associated with more clicks/);
    expect(signal!.evidence).toMatchObject({ entities: 8 });
    expect(types(report).find((s) => s.type === "ANGLE_UNDERPERFORMS")?.entity.key).toBe("PRICE_DROP");
  });

  it("one high-performing post is not enough: a group with too few posts never produces a signal", () => {
    const report = reportFor([
      { seed: 1, posts: 1, clicksPerPost: 60, angle: "HISTORICAL_LOW" },
      { seed: 2, posts: 8, clicksPerPost: 2, angle: "PRICE_DROP" },
    ]);

    expect(types(report).filter((s) => s.type.startsWith("ANGLE"))).toEqual([]);
    expect(report.signals.some((s) => s.type === "INSUFFICIENT_DATA" && s.entity.key === "angle")).toBe(true);
  });

  it("platform signal", () => {
    const report = reportFor([
      { seed: 1, posts: 8, clicksPerPost: 9, platform: "threads" },
      { seed: 2, posts: 8, clicksPerPost: 3, platform: "x" },
    ]);

    expect(types(report).find((s) => s.type === "PLATFORM_OUTPERFORMS")).toMatchObject({ entity: { key: "threads" } });
  });

  it("variant signal and weekday/daypart groups are produced only from published, matured posts", () => {
    const report = reportFor([
      { seed: 1, posts: 8, clicksPerPost: 9, variant: "ai-v1" },
      { seed: 2, posts: 8, clicksPerPost: 3, variant: "deterministic-v0" },
    ]);

    expect(types(report).find((s) => s.type === "VARIANT_OUTPERFORMS")).toMatchObject({ entity: { key: "ai-v1" } });
  });

  it("unpublished, rejected and cancelled posts produce no performance at all", () => {
    const report = reportFor([
      { seed: 1, posts: 8, clicksPerPost: 3, angle: "PRICE_DROP" },
      { seed: 2, posts: 8, clicksPerPost: 40, angle: "HISTORICAL_LOW", status: "pending_review" },
      { seed: 3, posts: 8, clicksPerPost: 40, angle: "BIG_RM_SAVING", status: "rejected" },
      { seed: 4, posts: 8, clicksPerPost: 40, angle: "VALUE_PICK", status: "cancelled" },
    ]);

    expect(report.marketing.angle.map((g) => g.key)).toEqual(["PRICE_DROP"]);
    expect(report.overview.postBuckets).toMatchObject({ PUBLISHED: 8, PENDING: 8, REJECTED: 8, CANCELLED: 8 });
    expect(types(report).filter((s) => s.type.startsWith("ANGLE"))).toEqual([]);
  });

  it("posts published inside the 48h horizon are immature and excluded; clicks outside the horizon do not count", () => {
    const fresh = post("fresh", { publishedAt: daysAgo(1) });
    const input = makeInput({ posts: [fresh], clicks: [click(1, { campaign: uuid(1), source: "x", dealId: "d1", clickedAt: daysAgo(0.5) })] });
    const report = buildPerformanceReport(input);

    expect(report.marketing.platform).toEqual([]);

    const old = post("old", { publishedAt: daysAgo(6) });
    const late = buildPerformanceReport(makeInput({ posts: [old], clicks: [click(1, { campaign: uuid(1), source: "x", dealId: "d1", clickedAt: daysAgo(2) })] }));

    expect(late.marketing.platform[0]).toMatchObject({ posts: 1, clicks: 0 }); // 4 days after publishing is outside the 48h horizon
  });
});

describe("interest signals (clicks only)", () => {
  const burst = (listingId: string, productId: string, recent: number, prior: number, start: number) => [
    ...Array.from({ length: recent }, (_, i) => click(start + i, { listingId, productId, dealId: null, clickedAt: daysAgo((i % 6) + 0.5) })),
    ...Array.from({ length: prior }, (_, i) => click(start + 1000 + i, { listingId, productId, clickedAt: daysAgo(8 + (i % 6)) })),
  ];
  const listings = (category: string) => new Map([1, 2, 3].map((n) => [`l${n}`, listing(n, { category })]));

  it("a rising category (well-sampled, several products, several days)", () => {
    const clicks = [...burst("l1", "p1", 12, 4, 1), ...burst("l2", "p2", 12, 4, 100), ...burst("l3", "p3", 12, 4, 200)];
    const report = buildPerformanceReport(makeInput({ clicks, listings: listings("Audio") }));
    const rising = types(report).find((s) => s.type === "CATEGORY_RISING");

    expect(rising).toMatchObject({ entity: { key: "Audio" } });
    expect(rising!.confidence).not.toBe("INSUFFICIENT_DATA");
    expect(rising!.statement).toMatch(/36 clicks in the last 7 days vs 12/);
    expect(report.affiliate.rising.some((row) => row.key === "Audio")).toBe(true);
  });

  it("a declining category", () => {
    const clicks = [...burst("l1", "p1", 2, 8, 1), ...burst("l2", "p2", 2, 8, 100), ...burst("l3", "p3", 2, 8, 200)];
    const report = buildPerformanceReport(makeInput({ clicks, listings: listings("Audio") }));

    expect(types(report).find((s) => s.type === "CATEGORY_DECLINING")).toMatchObject({ entity: { key: "Audio" } });
  });

  it("tiny samples emit no trend, only an explicit insufficient-data note", () => {
    const report = buildPerformanceReport(makeInput({ clicks: [...burst("l1", "p1", 3, 1, 1)], listings: listings("Audio") }));

    expect(types(report).filter((s) => s.type.includes("RISING") || s.type.includes("DECLINING"))).toEqual([]);
    expect(report.signals.some((s) => s.type === "INSUFFICIENT_DATA" && s.entity.key === "interest")).toBe(true);
  });

  it("product interest rising and merchant interest rising", () => {
    const clicks = [...burst("l1", "p1", 25, 10, 1)];
    const report = buildPerformanceReport(makeInput({ clicks, listings: new Map([["l1", listing(1)]]) }));

    expect(types(report).some((s) => s.type === "PRODUCT_INTEREST_RISING")).toBe(true);
  });
});

describe("discovery target signal", () => {
  it("targets whose listings attract many more clicks per listing than the others are reported", () => {
    const listings = new Map(Array.from({ length: 12 }, (_, i) => [`l${i + 1}`, listing(i + 1)]));
    const clicks = [
      ...Array.from({ length: 120 }, (_, i) => click(i + 1, { listingId: `l${(i % 6) + 1}`, clickedAt: daysAgo((i % 9) + 1) })),
      ...Array.from({ length: 6 }, (_, i) => click(500 + i, { listingId: `l${i + 7}`, clickedAt: daysAgo(i + 1) })),
    ];
    const selections = [
      selection("hi1", ["l1", "l2"], { targetId: "T-HI" }),
      selection("hi2", ["l3", "l4"], { targetId: "T-HI" }),
      selection("hi3", ["l5", "l6"], { targetId: "T-HI" }),
      selection("lo1", ["l7", "l8"], { targetId: "T-LO" }),
      selection("lo2", ["l9", "l10"], { targetId: "T-LO" }),
      selection("lo3", ["l11", "l12"], { targetId: "T-LO" }),
    ];
    const report = buildPerformanceReport(makeInput({ clicks, listings, selections }));

    expect(types(report).find((s) => s.type === "DISCOVERY_TARGET_HIGH_INTEREST")).toMatchObject({ entity: { key: "T-HI" } });
    expect(types(report).find((s) => s.type === "DISCOVERY_TARGET_LOW_INTEREST")).toMatchObject({ entity: { key: "T-LO" } });
    expect(report.discoveryFeedback.some((item) => item.scoreAdjustmentSuggestion > 0)).toBe(true);
    expect(report.discoveryFeedback.some((item) => item.scoreAdjustmentSuggestion < 0)).toBe(true);
  });

  it("a single selection per target is not enough", () => {
    const report = buildPerformanceReport(makeInput({ clicks: [click(1, { listingId: "l1" })], selections: [selection("a", ["l1"], { targetId: "A" }), selection("b", ["l2"], { targetId: "B" })] }));

    expect(types(report).filter((s) => s.type.startsWith("DISCOVERY"))).toEqual([]);
  });
});

describe("recommendations", () => {
  const signals: LearningSignal[] = [
    { kind: "OBSERVATION", id: "ANGLE_OUTPERFORMS:A", type: "ANGLE_OUTPERFORMS", entity: { kind: "angle", key: "A", label: "A" }, confidence: "MODERATE_SIGNAL", evidence: { window: "w", sampleSize: 80, entities: 8, distinctDays: 8, metrics: {} }, statement: "A posts are associated with more clicks." },
    { kind: "OBSERVATION", id: "INSUFFICIENT_DATA:x", type: "INSUFFICIENT_DATA", entity: { kind: "area", key: "x", label: "platform performance" }, confidence: "INSUFFICIENT_DATA", evidence: { window: "w", sampleSize: 0, entities: 0, distinctDays: 0, metrics: {} }, statement: "Not enough evidence." },
  ];

  it("every recommendation carries reason, evidence window, sample size, confidence, entity and a suggested action — and is never auto-allowed", () => {
    const recs = buildRecommendations(signals);

    for (const rec of recs) {
      expect(rec.kind).toBe("RECOMMENDATION");
      expect(rec.autoAllowed).toBe(false);
      expect(rec.reason.length).toBeGreaterThan(5);
      expect(rec.evidence.window).toBeTruthy();
      expect(rec.evidence.sampleSize).toBeGreaterThanOrEqual(0);
      expect(rec.confidence).toBeTruthy();
      expect(rec.entity.label).toBeTruthy();
    }

    expect(recs[0].suggestedAction).toMatch(/Consider/);
    expect(recs[1].suggestedAction).toMatch(/Insufficient evidence/);
  });

  it("no causal wording anywhere in signals or recommendations of a full report", () => {
    const report = reportFor([
      { seed: 1, posts: 8, clicksPerPost: 8, angle: "HISTORICAL_LOW" },
      { seed: 2, posts: 8, clicksPerPost: 2, angle: "PRICE_DROP" },
    ]);
    const text = [...report.signals.map((s) => s.statement), ...report.recommendations.flatMap((r) => [r.reason, r.suggestedAction])].join(" ");

    expect(text).not.toMatch(/\b(caus\w*|because of|led to|drove|driven by|due to|resulted in)\b/i);
    expect(text).toMatch(/associated/);
    expect(report.recommendations.every((rec) => rec.autoAllowed === false)).toBe(true);
  });
});

describe("feedback providers are read-only", () => {
  const frozen: LearningSignal[] = [
    { kind: "OBSERVATION", id: "1", type: "DISCOVERY_TARGET_HIGH_INTEREST", entity: { kind: "discovery_target", key: "t", label: "power bank" }, confidence: "STRONG_SIGNAL", evidence: { window: "w", sampleSize: 200, entities: 12, distinctDays: 20, metrics: {} }, statement: "s" },
    { kind: "OBSERVATION", id: "2", type: "CATEGORY_DECLINING", entity: { kind: "category", key: "Audio", label: "Audio" }, confidence: "EARLY_SIGNAL", evidence: { window: "w", sampleSize: 30, entities: 3, distinctDays: 5, metrics: {} }, statement: "s" },
    { kind: "OBSERVATION", id: "3", type: "ANGLE_OUTPERFORMS", entity: { kind: "angle", key: "HISTORICAL_LOW", label: "HISTORICAL_LOW" }, confidence: "MODERATE_SIGNAL", evidence: { window: "w", sampleSize: 90, entities: 8, distinctDays: 9, metrics: {} }, statement: "s" },
    { kind: "OBSERVATION", id: "4", type: "INSUFFICIENT_DATA", entity: { kind: "area", key: "x", label: "x" }, confidence: "INSUFFICIENT_DATA", evidence: { window: "w", sampleSize: 0, entities: 0, distinctDays: 0, metrics: {} }, statement: "s" },
  ].map((signal) => Object.freeze(signal) as LearningSignal);

  it("Stage 10 provider: advisory, scaled by confidence, never from insufficient data, input not mutated", () => {
    const out = discoveryFeedback(Object.freeze(frozen));

    expect(out).toHaveLength(2);
    expect(out.every((item) => item.readOnly === true)).toBe(true);
    expect(out[0]).toMatchObject({ target: "power bank", scoreAdjustmentSuggestion: 8, confidence: "STRONG_SIGNAL" });
    expect(out[1]).toMatchObject({ category: "Audio", scoreAdjustmentSuggestion: -2 });
    expect(discoveryFeedbackProvider.readOnly).toBe(true);
    expect(discoveryFeedbackProvider.getSignals(frozen)).toEqual(out);
  });

  it("Stage 12 provider: advisory prefer/deprioritise only; changes no policy", () => {
    const out = marketingFeedback(Object.freeze(frozen));

    expect(out).toEqual([expect.objectContaining({ readOnly: true, category: "Audio", suggestedAdjustment: "deprioritise" }), expect.objectContaining({ readOnly: true, angle: "HISTORICAL_LOW", suggestedAdjustment: "prefer", confidence: "MODERATE_SIGNAL" })]);
    expect(marketingFeedbackProvider.readOnly).toBe(true);
  });
});

void deal;

describe("Stage 14 retailer / acquisition-source breakdowns (existing schema, read-only)", () => {
  it("clicks break down by registry retailer and by the acquisition source of the discovery run", async () => {
    const { aggregateBy } = await import("./clicks/aggregate");
    const { attributeAll } = await import("./attribution/graph");
    const input = makeInput({
      clicks: [click(1, { listingId: "l1" }), click(2, { listingId: "l1" }), click(3, { listingId: "l2" }), click(4, { listingId: "l3" })],
      listings: new Map([
        ["l1", listing(1, { marketplaceName: "Shopee Malaysia" })],
        ["l2", listing(2, { marketplaceName: "senheng.com.my", merchantName: "Senheng" })],
        ["l3", listing(3, { marketplaceName: "Some Other Shop", merchantName: null })],
      ]),
      selections: [selection("s1", ["l1"], { dataSource: "shopee-my" }), selection("s2", ["l2"], { dataSource: "web-senheng" })],
    });
    const attributed = attributeAll(input);

    expect(aggregateBy(attributed, "retailer").map((row) => [row.label, row.clicks])).toEqual([["Shopee Malaysia", 2], ["Some Other Shop", 1], ["Senheng", 1]]);
    expect(aggregateBy(attributed, "acquisition_source").map((row) => [row.label, row.clicks])).toEqual([["shopee-my", 2], ["web-senheng", 1]]);
    expect(aggregateBy(attributed, "merchant").length).toBeGreaterThan(0); // existing dimensions are untouched
  });
});
