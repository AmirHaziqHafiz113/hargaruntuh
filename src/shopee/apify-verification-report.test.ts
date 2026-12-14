import { describe, expect, it } from "vitest";

import {
  APIFY_VERIFICATION_RESULT_CODES,
  buildApifyVerificationReport,
  classifyPipelineResult,
  describeApifyVerificationResult,
  MANUAL_DEAL_EXISTS_REASON,
  parseApifyVerificationReport,
  type ApifyVerificationReportInput,
} from "./apify-verification-report";

const NOW = new Date("2026-10-08T00:00:00.000Z");

function input(overrides: Partial<ApifyVerificationReportInput> = {}): ApifyVerificationReportInput {
  return { persisted: 1, eligible: 1, failedPrefilter: 0, skippedUnchangedPrice: 0, deferredBudgetUpfront: 0, attempted: 0, outcomes: [], failed: 0, budget: null, ...overrides };
}

const outcome = (result: ApifyVerificationReportInput["outcomes"][number]["result"]) => ({ listingId: "l1", itemId: "i1", result });

describe("classifyPipelineResult — only what the pipeline result can prove", () => {
  it.each([
    ["STRONG_DEAL", false, "activated"],
    ["WATCH", false, "weak_or_rejected"],
    ["IGNORE", false, "weak_or_rejected"],
    ["NOT_A_DEAL", false, "weak_or_rejected"],
    ["MARKET_BENCHMARK_UNAVAILABLE", false, "insufficient_market_evidence"],
    ["AI_UNAVAILABLE", false, "ai_unavailable"],
    ["RESOLUTION_FAILED", false, "failed"],
  ] as const)("%s (judge deferred: %s) -> %s", (status, exhausted, expected) => {
    expect(classifyPipelineResult({ status } as never, exhausted)).toBe(expected);
  });

  it("the optional evidence allowance running out is NOT a deferral: 'no evidence' stays 'insufficient_market_evidence' and a verdict stays a verdict", () => {
    expect(classifyPipelineResult({ status: "MARKET_BENCHMARK_UNAVAILABLE" }, false)).toBe("insufficient_market_evidence");
    expect(classifyPipelineResult({ status: "AI_UNAVAILABLE" }, false)).toBe("ai_unavailable");
    expect(classifyPipelineResult({ status: "WATCH" }, false)).toBe("weak_or_rejected");
  });

  it("only a deliberately skipped judge (required capacity not intact) is a budget deferral", () => {
    expect(classifyPipelineResult({ status: "AI_UNAVAILABLE" }, true)).toBe("deferred_budget");
    // A genuine verdict is a verdict even if the judge deferral flag were set.
    expect(classifyPipelineResult({ status: "WATCH" }, true)).toBe("weak_or_rejected");
  });

  it("tells a manually-owned deal from an unchanged automated one using the pipeline's own shared reason string", () => {
    expect(classifyPipelineResult({ status: "ALREADY_EXISTS", verdictReason: MANUAL_DEAL_EXISTS_REASON }, false)).toBe("skipped_existing_manual_deal");
    expect(classifyPipelineResult({ status: "ALREADY_EXISTS", verdictReason: "This exact Shopee deal is already active." }, false)).toBe("already_active");
  });
});

describe("buildApifyVerificationReport", () => {
  it("deferred_budget (before any call): nothing attempted, deferred=1, budget recorded", () => {
    const report = buildApifyVerificationReport(input({ deferredBudgetUpfront: 1, budget: { used: 24, limit: 24 } }), NOW);

    expect(report).toMatchObject({ version: 1, recordedAt: NOW.toISOString(), result: "deferred_budget", attempted: 0, verified: 0, activated: 0, deferred: 1, skipped: 0, budget: { used: 24, limit: 24 } });
    expect(report.counts.deferredBudgetUpfront).toBe(1);
  });

  it("deferred_budget (mid-run): the market comparison ran out of requests", () => {
    const report = buildApifyVerificationReport(input({ attempted: 1, outcomes: [outcome("deferred_budget")], budget: { used: 45, limit: 45 } }), NOW);

    expect(report).toMatchObject({ result: "deferred_budget", attempted: 1, verified: 1, deferred: 1, activated: 0 });
    expect(report.counts.deferredBudgetMidRun).toBe(1);
  });

  it("insufficient_market_evidence", () => {
    const report = buildApifyVerificationReport(input({ attempted: 1, outcomes: [outcome("insufficient_market_evidence")] }), NOW);

    expect(report).toMatchObject({ result: "insufficient_market_evidence", verified: 1, deferred: 0 });
    expect(report.counts.insufficientMarketEvidence).toBe(1);
  });

  it("activated: a success summary an operator can read without querying anything else", () => {
    const report = buildApifyVerificationReport(input({ attempted: 1, outcomes: [outcome("activated")] }), NOW);

    expect(report).toMatchObject({ result: "activated", attempted: 1, verified: 1, activated: 1, deferred: 0, skipped: 0 });
    expect(describeApifyVerificationResult("activated")).toMatch(/activated/i);
  });

  it("no_candidates: nothing persisted, nothing skipped", () => {
    expect(buildApifyVerificationReport(input({ persisted: 0, eligible: 0 }), NOW)).toMatchObject({ result: "no_candidates", attempted: 0, verified: 0, deferred: 0, skipped: 0 });
  });

  it("skipped_unchanged_price and skipped_existing_manual_deal count as skipped", () => {
    const unchanged = buildApifyVerificationReport(input({ eligible: 0, skippedUnchangedPrice: 1 }), NOW);
    const manual = buildApifyVerificationReport(input({ attempted: 1, outcomes: [outcome("skipped_existing_manual_deal")] }), NOW);

    expect(unchanged).toMatchObject({ result: "skipped_unchanged_price", skipped: 1 });
    expect(manual).toMatchObject({ result: "skipped_existing_manual_deal", skipped: 1, activated: 0 });
  });

  it("ai_unavailable, weak_or_rejected and failed are each reported distinctly", () => {
    expect(buildApifyVerificationReport(input({ attempted: 1, outcomes: [outcome("ai_unavailable")] }), NOW).result).toBe("ai_unavailable");
    expect(buildApifyVerificationReport(input({ attempted: 1, outcomes: [outcome("weak_or_rejected")] }), NOW).result).toBe("weak_or_rejected");
    expect(buildApifyVerificationReport(input({ attempted: 1, failed: 1 }), NOW)).toMatchObject({ result: "failed", verified: 0, attempted: 1 });
  });

  it("the most significant outcome wins when there are several", () => {
    expect(buildApifyVerificationReport(input({ attempted: 2, outcomes: [outcome("weak_or_rejected"), outcome("activated")] }), NOW).result).toBe("activated");
    expect(buildApifyVerificationReport(input({ attempted: 2, outcomes: [outcome("weak_or_rejected")], failed: 1 }), NOW).result).toBe("failed");
  });

  it("every code has a human-readable description", () => {
    for (const code of APIFY_VERIFICATION_RESULT_CODES) {
      expect(describeApifyVerificationResult(code).length).toBeGreaterThan(10);
    }
  });

  it("carries no secrets or free-text from external sources — only counts, ids and codes", () => {
    const json = JSON.stringify(buildApifyVerificationReport(input({ attempted: 1, outcomes: [outcome("weak_or_rejected")], budget: { used: 45, limit: 45 } }), NOW));

    expect(json).not.toMatch(/token|secret|authorization|bearer/i);
  });
});

describe("parseApifyVerificationReport", () => {
  it("round-trips a report stored in import_runs.metadata", () => {
    const report = buildApifyVerificationReport(input({ attempted: 1, outcomes: [outcome("activated")] }), NOW);

    expect(parseApifyVerificationReport({ apifyShopeeVerification: report, other: 1 })).toEqual(report);
  });

  it.each([null, undefined, {}, [], "x", { apifyShopeeVerification: null }, { apifyShopeeVerification: { version: 2 } }, { apifyShopeeVerification: { version: 1, result: "bogus" } }])(
    "returns null (never throws) for metadata that holds no valid report: %p",
    (metadata) => {
      expect(parseApifyVerificationReport(metadata)).toBeNull();
    }
  );
});
