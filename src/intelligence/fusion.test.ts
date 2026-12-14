import { describe, expect, it } from "vitest";

import { fuseEvidence } from "./fusion";
import { computeHistoryStats } from "./history";
import { computeMarketStats } from "./market-stats";
import { dailySeries, daysAgo, NOW, obs } from "./test-helpers";
import type { HistoryStats } from "./types";

const market = (...inputs: ReturnType<typeof obs>[]) => computeMarketStats(inputs, NOW);
const threeRetailers = (base = 285) => market(obs("a.my", base - 6), obs("b.my", base), obs("c.my", base + 6));
const twoRetailers = () => market(obs("a.my", 280), obs("b.my", 290));
/** ~90 days around 265 with a 229 low early on; the last observation is `current`. */
function history(current: number, median = 265): HistoryStats {
  const series = dailySeries(95, (d) => (d === 0 ? current : d === 60 ? 229 : median + (d % 3) - 1));

  return computeHistoryStats(series, current, NOW);
}

describe("market only", () => {
  it("3 retailers (HIGH) with no history: reference = market median, safe", () => {
    const fused = fuseEvidence({ currentPrice: 199, history: null, market: threeRetailers(), sellerOriginalPrice: null });

    expect(fused.referenceSource).toBe("market");
    expect(fused.referencePrice).toBe(285);
    expect(fused.confidence).toBe("HIGH");
    expect(fused.safeForAutomatedActivation).toBe(true);
    expect(fused.marketPosition).toBe("below_market_median");
    expect(fused.historyQuality).toBe("insufficient");
    expect(fused.discountVsReferencePct).toBeCloseTo(30.18, 1);
  });

  it("2 retailers (MEDIUM) is enough for the gate; 1 retailer is not", () => {
    expect(fuseEvidence({ currentPrice: 200, history: null, market: twoRetailers(), sellerOriginalPrice: null }).safeForAutomatedActivation).toBe(true);

    const one = fuseEvidence({ currentPrice: 200, history: null, market: market(obs("a.my", 280)), sellerOriginalPrice: null });

    expect(one.safeForAutomatedActivation).toBe(false);
    expect(one.referencePrice).toBeNull();
    expect(one.ignored.some((item) => item.reason.includes("only one independent retailer"))).toBe(true);
  });

  it("a price at/above the market reference is never safe", () => {
    const fused = fuseEvidence({ currentPrice: 290, history: null, market: twoRetailers(), sellerOriginalPrice: null });

    expect(fused.safeForAutomatedActivation).toBe(false);
    expect(fused.unsafeReasons.join(" ")).toMatch(/not below/);
  });
});

describe("seller original price is never independent evidence", () => {
  it("seller price alone: no reference, unsafe, INSUFFICIENT — even with a huge claimed discount", () => {
    const fused = fuseEvidence({ currentPrice: 50, history: null, market: null, sellerOriginalPrice: 159 });

    expect(fused.referencePrice).toBeNull();
    expect(fused.referenceSource).toBe("seller_original_price");
    expect(fused.safeForAutomatedActivation).toBe(false);
    expect(fused.dealConfidence).toBe("INSUFFICIENT");
    expect(fused.ignored.some((item) => item.kind === "seller_original_price")).toBe(true);
  });

  it("with real market evidence the seller price is still ignored (not blended, not a reference)", () => {
    const fused = fuseEvidence({ currentPrice: 199, history: null, market: twoRetailers(), sellerOriginalPrice: 999 });

    expect(fused.referencePrice).toBe(285);
    expect(fused.contributing.some((item) => item.kind === "seller_original_price")).toBe(false);
  });
});

describe("history", () => {
  it("meaningful history alone supports a MEDIUM, history-sourced reference — only at a historical low with a big discount", () => {
    const fused = fuseEvidence({ currentPrice: 199, history: history(199), market: null, sellerOriginalPrice: null });

    expect(fused.referenceSource).toBe("history");
    expect(fused.confidence).toBe("MEDIUM");
    expect(fused.historicalPosition).toBe("new_historical_low");
    expect(fused.safeForAutomatedActivation).toBe(true);
    expect(fused.dealConfidence).not.toBe("VERY_HIGH");
  });

  it("history alone is NOT safe when the discount is modest or the price is not near its low", () => {
    const modest = fuseEvidence({ currentPrice: 240, history: history(240), market: null, sellerOriginalPrice: null });

    expect(modest.safeForAutomatedActivation).toBe(false);
    expect(modest.unsafeReasons.join(" ")).toMatch(/20%|low/);
  });

  it("thin history (one snapshot, or limited) is ignored with a reason, never used", () => {
    const thin = computeHistoryStats(dailySeries(3, () => 300), 300, NOW);
    const fused = fuseEvidence({ currentPrice: 150, history: thin, market: null, sellerOriginalPrice: null });

    expect(fused.referencePrice).toBeNull();
    expect(fused.safeForAutomatedActivation).toBe(false);
    expect(fused.ignored.some((item) => item.kind === "history")).toBe(true);
  });

  it("an erratic history cannot define a 'typical' price", () => {
    const wild = computeHistoryStats(dailySeries(60, (d) => (d % 2 === 0 ? 100 : 400)), 100, NOW);

    expect(fuseEvidence({ currentPrice: 100, history: wild, market: null, sellerOriginalPrice: null }).referencePrice).toBeNull();
  });

  it("an unavailable history (outage) is 'no information', never a negative that blocks market-qualified evidence", () => {
    const fused = fuseEvidence({ currentPrice: 199, history: null, market: threeRetailers(), sellerOriginalPrice: null });

    expect(fused.safeForAutomatedActivation).toBe(true);
  });
});

describe("market + history", () => {
  it("agreement: weighted blend as the reference and confidence rises one tier (capped at HIGH)", () => {
    const fused = fuseEvidence({ currentPrice: 199, history: history(199, 265), market: twoRetailers(), sellerOriginalPrice: null });

    expect(fused.referenceSource).toBe("market_and_history");
    expect(fused.referencePrice).toBeGreaterThan(264);
    expect(fused.referencePrice).toBeLessThan(286);
    expect(fused.confidence).toBe("HIGH"); // MEDIUM market + agreeing meaningful history
    expect(fused.evidenceStrength).toBe(2);
    expect(fused.reasons.join(" ")).toMatch(/agree/);
  });

  it("disagreement: the CONSERVATIVE (lower) reference wins and confidence drops a tier", () => {
    const cheapHistory = history(199, 205); // always cheap on this listing
    const fused = fuseEvidence({ currentPrice: 199, history: cheapHistory, market: threeRetailers(), sellerOriginalPrice: null });

    expect(fused.referencePrice).toBe(Math.min(285, cheapHistory.windows[90]?.median ?? 285));
    expect(fused.confidence).toBe("MEDIUM"); // HIGH market - 1
    expect(fused.reasons.join(" ")).toMatch(/disagree/);
  });

  it("the worked example: RM199 vs market ~RM285, 90d median ~265, 90d low 229, 3 retailers => VERY_HIGH, new historical low", () => {
    const fused = fuseEvidence({ currentPrice: 199, history: history(199, 265), market: threeRetailers(285), sellerOriginalPrice: null });

    expect(fused.safeForAutomatedActivation).toBe(true);
    expect(fused.confidence).toBe("HIGH");
    expect(fused.marketMedian).toBe(285);
    expect(fused.median90d).toBeGreaterThan(260);
    expect(fused.historicalLow90d).toBe(199);
    expect(fused.discountVsReferencePct).toBeGreaterThan(25);
    expect(fused.dealConfidence).toBe("VERY_HIGH");
  });
});

describe("official RRP supports, never drives", () => {
  const rrp = (price: number) => obs("brand.my", price, { sourceType: "OFFICIAL_MY_RRP", isOfficialRrp: true, observedAt: daysAgo(10) });

  it("RRP alone is not a reference and not safe", () => {
    const fused = fuseEvidence({ currentPrice: 199, history: null, market: market(rrp(399)), sellerOriginalPrice: null });

    expect(fused.referencePrice).toBeNull();
    expect(fused.referenceSource).toBe("official_rrp");
    expect(fused.safeForAutomatedActivation).toBe(false);
  });

  it("an RRP BELOW the market median caps the reference (a reference above the official price is suspect)", () => {
    const fused = fuseEvidence({ currentPrice: 199, history: null, market: market(obs("a.my", 280), obs("b.my", 290), rrp(270)), sellerOriginalPrice: null });

    expect(fused.referencePrice).toBe(270);
    expect(fused.reasons.join(" ")).toMatch(/capped/);
  });

  it("a consistent RRP lifts a MEDIUM market to HIGH", () => {
    const fused = fuseEvidence({ currentPrice: 199, history: null, market: market(obs("a.my", 280), obs("b.my", 290), rrp(399)), sellerOriginalPrice: null });

    expect(fused.confidence).toBe("HIGH");
    expect(fused.officialRrp).toBe(399);
  });
});

describe("deal confidence", () => {
  it("MEDIUM for a modest verified discount on MEDIUM evidence", () => {
    expect(fuseEvidence({ currentPrice: 250, history: null, market: twoRetailers(), sellerOriginalPrice: null }).dealConfidence).toBe("MEDIUM"); // ~12%
  });

  it("tiers", () => {
    const high = threeRetailers(); // HIGH market

    expect(fuseEvidence({ currentPrice: 240, history: null, market: high, sellerOriginalPrice: null }).dealConfidence).toBe("HIGH"); // ~16%
    expect(fuseEvidence({ currentPrice: 270, history: null, market: high, sellerOriginalPrice: null }).dealConfidence).toBe("LOW"); // ~5%
    expect(fuseEvidence({ currentPrice: 99, history: null, market: null, sellerOriginalPrice: 300 }).dealConfidence).toBe("INSUFFICIENT");
    expect(fuseEvidence({ currentPrice: 100, history: null, market: market(obs("a.my", 280)), sellerOriginalPrice: null }).dealConfidence).toBe("INSUFFICIENT");
  });
});
