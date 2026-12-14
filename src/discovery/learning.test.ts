import { describe, expect, it } from "vitest";

import type { ApifyShopeeVerificationReport } from "@/shopee/apify-verification-report";

import { buildDiscoveryOutcome } from "./learning";

type Counts = Partial<ApifyShopeeVerificationReport["counts"]>;

function report(overrides: Partial<Omit<ApifyShopeeVerificationReport, "counts">> & { counts?: Counts } = {}): ApifyShopeeVerificationReport {
  const { counts, ...rest } = overrides;

  return {
    version: 1,
    recordedAt: "2026-10-15T00:00:00.000Z",
    result: "weak_or_rejected",
    attempted: 1,
    verified: 1,
    activated: 0,
    deferred: 0,
    skipped: 0,
    counts: {
      persisted: 1,
      eligible: 1,
      failedPrefilter: 0,
      skippedUnchangedPrice: 0,
      skippedExistingManualDeal: 0,
      deferredBudgetUpfront: 0,
      deferredBudgetMidRun: 0,
      weakOrRejected: 1,
      insufficientMarketEvidence: 0,
      aiUnavailable: 0,
      alreadyActive: 0,
      failed: 0,
      ...counts,
    },
    budget: { used: 30, limit: 42 },
    candidates: [],
    ...rest,
  };
}

describe("buildDiscoveryOutcome — commercial vs operational", () => {
  it("activated is evaluated, with the activation counted", () => {
    const o = buildDiscoveryOutcome(report({ result: "activated", activated: 1, counts: { weakOrRejected: 0 } }), ["l1"]);

    expect(o).toMatchObject({ kind: "evaluated", activated: 1, verified: 1, listingIds: ["l1"] });
  });

  it("weak_or_rejected is evaluated (a modest, real verdict)", () => {
    expect(buildDiscoveryOutcome(report(), ["l1"])).toMatchObject({ kind: "evaluated", weakOrRejected: 1 });
  });

  it("insufficient_market_evidence is evaluated and recorded separately, not as weakness", () => {
    const o = buildDiscoveryOutcome(report({ result: "insufficient_market_evidence", counts: { weakOrRejected: 0, insufficientMarketEvidence: 1 } }), ["l1"]);

    expect(o).toMatchObject({ kind: "evaluated", insufficientMarketEvidence: 1, weakOrRejected: 0 });
  });

  it.each([
    ["deferred_budget", { deferredBudgetMidRun: 1, weakOrRejected: 0 } as Counts],
    ["deferred_budget (upfront)", { deferredBudgetUpfront: 1, weakOrRejected: 0 }],
    ["ai_unavailable", { aiUnavailable: 1, weakOrRejected: 0 }],
    ["failed", { failed: 1, weakOrRejected: 0 }],
  ] as Array<[string, Counts]>)("%s is OPERATIONAL — it never says anything about the target", (_name, counts) => {
    const o = buildDiscoveryOutcome(report({ result: "failed", counts }), ["l1"]);

    expect(o.kind).toBe("operational");
    expect(o.operational).toBe(1);
    expect(o.weakOrRejected + o.insufficientMarketEvidence + o.activated).toBe(0);
  });

  it("a search that found nothing usable is a cheap, REAL answer (evaluated, no eligible listing)", () => {
    const o = buildDiscoveryOutcome(report({ result: "no_candidates", counts: { persisted: 0, eligible: 0, weakOrRejected: 0 } }), []);

    expect(o).toMatchObject({ kind: "evaluated", eligible: 0, persisted: 0 });
  });

  it("a missing report (verification never completed) is operational", () => {
    expect(buildDiscoveryOutcome(null, ["l1"])).toMatchObject({ kind: "operational", operational: 1, listingIds: ["l1"] });
  });
});

describe("buildDiscoveryOutcome — price-intelligence coverage signals", () => {
  const candidate = (intelligence: Partial<NonNullable<ApifyShopeeVerificationReport["candidates"][number]["intelligence"]>>) => ({
    listingId: "l1",
    itemId: "1",
    result: "insufficient_market_evidence" as const,
    intelligence: { referenceSource: "market", confidence: "HIGH", dealConfidence: "HIGH", safeForAutomatedActivation: true, historyQuality: "meaningful", historicalPosition: "new_90d_low", marketRetailerCount: 3, marketObservationCount: 3, newestObservationAgeDays: 1, discountVsReferencePct: 30, rejectedObservations: 0, ...intelligence },
  });

  it("counts covered / high-confidence / historical-low candidates", () => {
    const o = buildDiscoveryOutcome(report({ candidates: [candidate({})] }), ["l1"]);

    expect(o.intelligence).toEqual({ candidates: 1, covered: 1, highConfidence: 1, historicalLow: 1 });
  });

  it("a coverage failure (no credible evidence) is recorded as NOT covered — yet it is not an 'empty' search and not a demand penalty", () => {
    const o = buildDiscoveryOutcome(report({ result: "insufficient_market_evidence", counts: { weakOrRejected: 0, insufficientMarketEvidence: 1 }, candidates: [candidate({ confidence: "INSUFFICIENT", dealConfidence: "INSUFFICIENT", safeForAutomatedActivation: false, historicalPosition: "insufficient_history" })] }), ["l1"]);

    expect(o.intelligence).toEqual({ candidates: 1, covered: 0, highConfidence: 0, historicalLow: 0 });
    expect(o.kind).toBe("evaluated");
    expect(o.eligible).toBe(1); // it had a real candidate: not an empty search
  });

  it("outcomes without intelligence (older runs) carry no intelligence block", () => {
    expect(buildDiscoveryOutcome(report(), ["l1"]).intelligence).toBeUndefined();
  });
});
