import { describe, expect, it } from "vitest";

import { classifyMarketConfidence, computeMarketStats } from "./market-stats";
import { classifyObservation } from "./observation-policy";
import { daysAgo, NOW, obs } from "./test-helpers";

const stats = (...inputs: ReturnType<typeof obs>[]) => computeMarketStats(inputs, NOW);

describe("retailer trust model", () => {
  it("HIGH: authorised retailer + HIGH identity + exact variant + fresh", () => {
    expect(classifyObservation(obs("a.my", 100, { sourceType: "AUTHORIZED_RETAILER" }), NOW)).toEqual({ quality: "HIGH" });
  });

  it("MEDIUM: established retailer + HIGH identity + exact variant; or authorised with MEDIUM identity", () => {
    expect(classifyObservation(obs("a.my", 100), NOW)).toEqual({ quality: "MEDIUM" });
    expect(classifyObservation(obs("a.my", 100, { sourceType: "AUTHORIZED_RETAILER", identityConfidence: "MEDIUM" }), NOW)).toEqual({ quality: "MEDIUM" });
  });

  it.each([
    ["marketplace seller page", { sourceType: "MARKETPLACE" as const }],
    ["unknown (verified) retailer", { sourceType: "VERIFIED_UNKNOWN_RETAILER" as const }],
    ["ambiguous variant", { variantSafety: "ambiguous_variant" as const }],
    ["unknown variant", { variantSafety: "unknown_variant" as const }],
    ["stale observation", { observedAt: daysAgo(40) }],
  ])("LOW: %s — usable as context, never as strong evidence", (_name, overrides) => {
    expect(classifyObservation(obs("a.my", 100, overrides), NOW)).toEqual({ quality: "LOW" });
  });

  it.each([
    ["LOW identity", { identityConfidence: "LOW" as const }],
    ["out of stock", { availability: "out_of_stock" as const }],
    ["no URL", { url: "" }],
    ["no price", { price: 0 }],
  ])("rejected: %s", (_name, overrides) => {
    expect(classifyObservation(obs("a.my", 100, overrides), NOW)).toHaveProperty("rejected");
  });
});

describe("market statistics", () => {
  it("ONE trusted retailer is recorded and exposed but is NEVER a HIGH (or even MEDIUM) market reference", () => {
    const s = stats(obs("a.my", 279));

    expect(s.retailerCount).toBe(1);
    expect(s.median).toBe(279);
    expect(s.confidence).toBe("LOW");
  });

  it("two trusted retailers -> MEDIUM; three -> HIGH", () => {
    expect(stats(obs("a.my", 279), obs("b.my", 289)).confidence).toBe("MEDIUM");
    expect(stats(obs("a.my", 279), obs("b.my", 289), obs("c.my", 299)).confidence).toBe("HIGH");
    expect(classifyMarketConfidence(0, 0)).toBe("INSUFFICIENT");
  });

  it("two TOP-tier retailers are HIGH", () => {
    const top = { sourceType: "AUTHORIZED_RETAILER" as const };

    expect(stats(obs("a.my", 279, top), obs("b.my", 289, top)).confidence).toBe("HIGH");
  });

  it("retailer diversity counts DISTINCT hosts: three pages on one retailer are one retailer", () => {
    const s = stats(obs("a.my", 279, { url: "https://a.my/1" }), obs("a.my", 281, { url: "https://a.my/2" }), obs("a.my", 283, { url: "https://a.my/3" }));

    expect(s.observationCount).toBe(3);
    expect(s.retailerCount).toBe(1);
    expect(s.confidence).toBe("LOW");
  });

  it("LOW-quality observations (marketplace/unknown retailer) never count toward the reference — they stay informational", () => {
    const s = stats(obs("a.my", 279), obs("lazada.example", 150, { sourceType: "MARKETPLACE" }), obs("unknown.example", 120, { sourceType: "VERIFIED_UNKNOWN_RETAILER" }));

    expect(s.median).toBe(279);
    expect(s.retailerCount).toBe(1);
    expect(s.informational).toHaveLength(2);
    expect(s.qualityCounts.LOW).toBe(2);
  });

  it("three UNKNOWN retailers are still not a trusted market", () => {
    const unknown = { sourceType: "VERIFIED_UNKNOWN_RETAILER" as const };
    const s = stats(obs("a.example", 100, unknown), obs("b.example", 101, unknown), obs("c.example", 102, unknown));

    expect(s.confidence).toBe("INSUFFICIENT");
    expect(s.median).toBeNull();
  });

  it("stale retailer observations stop counting", () => {
    const s = stats(obs("a.my", 279, { observedAt: daysAgo(30) }), obs("b.my", 289, { observedAt: daysAgo(30) }));

    expect(s.median).toBeNull();
    expect(s.informational).toHaveLength(2);
  });

  it("one extreme retailer price does not distort the median (outlier excluded and reported)", () => {
    const s = stats(obs("a.my", 280), obs("b.my", 285), obs("c.my", 290), obs("d.my", 900));

    expect(s.median).toBe(285);
    expect(s.high).toBe(290);
    expect(s.rejected.some((rejection) => rejection.reasons.join(" ").includes("outlier"))).toBe(true);
  });

  it("official RRP is reported separately and never enters the retail median", () => {
    const rrp = obs("brand.my", 399, { sourceType: "OFFICIAL_MY_RRP", isOfficialRrp: true, observedAt: daysAgo(30) });
    const s = stats(obs("a.my", 279), obs("b.my", 289), rrp);

    expect(s.officialRrp).toBe(399);
    expect(s.median).toBe(284);
    expect(s.retailerCount).toBe(2);
  });

  it("an RRP lives longer than a retailer price (still fresh at 30 days)", () => {
    expect(stats(obs("brand.my", 399, { sourceType: "OFFICIAL_MY_RRP", isOfficialRrp: true, observedAt: daysAgo(30) })).officialRrp).toBe(399);
  });

  it("a mismatched variant is rejected, not merely down-weighted", () => {
    const s = computeMarketStats([{ ...obs("a.my", 279), variantVerdict: "mismatched_variant" as const }], NOW);

    expect(s.rejected[0].reasons).toContain("different product variant");
    expect(s.median).toBeNull();
  });

  it("freshness is reported", () => {
    const s = stats(obs("a.my", 279, { observedAt: daysAgo(1) }), obs("b.my", 289, { observedAt: daysAgo(6) }));

    expect(s.newestAgeDays).toBeCloseTo(1, 5);
    expect(s.oldestAgeDays).toBeCloseTo(6, 5);
  });
});
