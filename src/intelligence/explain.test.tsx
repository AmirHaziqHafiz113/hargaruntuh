import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PriceIntelligenceSection } from "@/components/products/PriceIntelligenceSection";

import { describeSafety, explainFusedEvidence } from "./explain";
import { fuseEvidence } from "./fusion";
import { computeHistoryStats } from "./history";
import { computeMarketStats } from "./market-stats";
import { buildSnapshot, readSnapshot } from "./snapshot";
import { dailySeries, NOW, obs } from "./test-helpers";

const market3 = computeMarketStats([obs("a.my", 279), obs("b.my", 285), obs("c.my", 291)], NOW);
const richHistory = (current: number) => computeHistoryStats(dailySeries(95, (d) => (d === 0 ? current : 265 + (d % 3) - 1)), current, NOW);

describe("deterministic explanations", () => {
  it("explains a verified deal from facts: market saving, verified retailers, a real 90-day low", () => {
    const fused = fuseEvidence({ currentPrice: 199, history: richHistory(199), market: market3, sellerOriginalPrice: null });
    const explanation = explainFusedEvidence(fused);

    expect(explanation.bullets.join(" | ")).toMatch(/below the Malaysian market median/);
    expect(explanation.bullets).toContain("Verified against 3 independent retailers");
    expect(explanation.bullets.join(" | ")).toMatch(/Lowest price Cheapskit has observed/);
    expect(explanation.typicalLine).toMatch(/^RM199 now vs typical RM\d+–RM285$/);
    expect(explanation.confidenceLabel).toBe("Very high");
    expect(explanation.limitedDataNote).toBeNull();
  });

  it("NEVER claims a 90-day low without meaningful history — and says so", () => {
    const thin = computeHistoryStats(dailySeries(3, () => 300), 100, NOW);
    const fused = fuseEvidence({ currentPrice: 100, history: thin, market: market3, sellerOriginalPrice: null });
    const text = explainFusedEvidence(fused).bullets.join(" | ");

    expect(text).not.toMatch(/90 days|lowest|historical low/i);
    expect(explainFusedEvidence(fused).limitedDataNote).toBe("Limited price history");
  });

  it("insufficient evidence: no bullets, no typical line", () => {
    const fused = fuseEvidence({ currentPrice: 100, history: null, market: null, sellerOriginalPrice: 300 });
    const explanation = explainFusedEvidence(fused);

    expect(explanation.bullets).toEqual([]);
    expect(explanation.typicalLine).toBeNull();
    expect(explanation.confidenceLabel).toBe("Not enough evidence");
    expect(describeSafety(fused)).toMatch(/Not safe for automated activation/);
  });

  it("never exposes AI reasoning, budgets or internals", () => {
    const fused = fuseEvidence({ currentPrice: 199, history: null, market: market3, sellerOriginalPrice: null });
    const dump = JSON.stringify(explainFusedEvidence(fused)).toLowerCase();

    for (const forbidden of ["deepseek", "budget", "token", "envelope", "subrequest", "chain-of-thought"]) {
      expect(dump).not.toContain(forbidden);
    }
  });
});

describe("snapshot", () => {
  const fused = fuseEvidence({ currentPrice: 199, history: richHistory(199), market: market3, sellerOriginalPrice: null });
  const snapshot = buildSnapshot(fused, richHistory(199), market3, NOW);

  it("round-trips through a deal's reason jsonb and is ignored when absent or malformed", () => {
    expect(readSnapshot({ priceIntelligence: JSON.parse(JSON.stringify(snapshot)) })?.referencePrice).toBe(fused.referencePrice);
    expect(readSnapshot({})).toBeNull();
    expect(readSnapshot(null)).toBeNull();
    expect(readSnapshot({ priceIntelligence: { version: 99 } })).toBeNull();
  });

  it("records the diagnostics an operator needs: reference + source, confidence, counts, ignored evidence, safety", () => {
    expect(snapshot).toMatchObject({ referenceSource: expect.any(String), safeForAutomatedActivation: true, marketRetailerCount: 3, marketObservationCount: 3, historicalLow90d: 199 });
    expect(snapshot.ignored).toBeInstanceOf(Array);
    expect(snapshot.history).toMatchObject({ quality: "meaningful" });
  });
});

describe("public Price Intelligence section", () => {
  const markup = (snapshot: Parameters<typeof PriceIntelligenceSection>[0]["snapshot"]) => renderToStaticMarkup(<PriceIntelligenceSection snapshot={snapshot} />);

  it("renders the verified figures, reasons and confidence", () => {
    const fused = fuseEvidence({ currentPrice: 199, history: richHistory(199), market: market3, sellerOriginalPrice: null });
    const html = markup(buildSnapshot(fused, richHistory(199), market3, NOW));

    expect(html).toContain("Price intelligence");
    expect(html).toContain("Typical market");
    expect(html).toContain("90-day median");
    expect(html).toContain("90-day low");
    expect(html).toContain("Why this is a deal");
    expect(html).toContain("Very high");
  });

  it("renders NOTHING for missing, unsafe or reference-less snapshots (no empty or hopeful panels)", () => {
    const unsafe = fuseEvidence({ currentPrice: 100, history: null, market: null, sellerOriginalPrice: 300 });

    expect(markup(null)).toBe("");
    expect(markup(undefined)).toBe("");
    expect(markup(buildSnapshot(unsafe, null, null, NOW))).toBe("");
  });

  it("omits a figure the snapshot does not have instead of faking it, and states thin history", () => {
    const fused = fuseEvidence({ currentPrice: 199, history: null, market: market3, sellerOriginalPrice: null });
    const html = markup(buildSnapshot(fused, null, market3, NOW));

    expect(html).toContain("Typical market");
    expect(html).not.toContain("90-day median");
    expect(html).not.toContain("90-day low");
    expect(html).toContain("Limited price history");
  });
});
