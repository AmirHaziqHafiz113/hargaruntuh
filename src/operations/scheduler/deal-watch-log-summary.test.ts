import { describe, expect, it } from "vitest";

import { formatDealWatchStartLogLine, formatDealWatchTargetLogLine, formatDealWatchTickSummaryLine } from "./deal-watch-log-summary";
import type { DealWatchTargetOutcome } from "./run-due-deal-watch-pages";

function outcome(overrides: Partial<DealWatchTargetOutcome> = {}): DealWatchTargetOutcome {
  return {
    sourceSlug: "senheng-my",
    watchUrl: "https://www.example.com/hot-deals",
    status: "changed",
    productsSeen: 20,
    productsNew: 2,
    pricesChanged: 1,
    discountsChanged: 0,
    productsRemoved: 0,
    candidatesInspected: 3,
    filteredOut: 1,
    filterUnavailable: 0,
    filterNoCurrentPrice: 0,
    filterNoReferenceOrPrevious: 1,
    filterPriceNotLower: 0,
    filterBelowThreshold: 0,
    periodicRechecks: 0,
    detailInspectionsDeferred: 0,
    dealEvaluationsDeferred: 0,
    aiVerifierCalls: 2,
    aiVerifierVerified: 1,
    aiVerifierUncertain: 1,
    aiVerifierInvalid: 0,
    aiVerifierUnavailable: 0,
    aiVerifierSkippedUnchanged: 0,
    aiVerifierRetryDeferred: 0,
    noIngestibleListing: 0,
    factualIngestionFailed: 0,
    manualTakeover: 0,
    dealCandidatesCreated: 1,
    dealsExpired: 0,
    durationMs: 734,
    ...overrides,
  };
}

describe("formatDealWatchStartLogLine — concise per-target start log (task item 12)", () => {
  it("is a single line naming the source and watch URL", () => {
    const line = formatDealWatchStartLogLine("senheng-my", "https://www.example.com/hot-deals");

    expect(line.split("\n")).toHaveLength(1);
    expect(line).toContain("senheng-my");
    expect(line).toContain("https://www.example.com/hot-deals");
  });
});

describe("formatDealWatchTargetLogLine — replaces the old ambiguous log (task item 12)", () => {
  it("reports every required field on one line", () => {
    const line = formatDealWatchTargetLogLine(outcome());

    expect(line.split("\n")).toHaveLength(1);
    expect(line).toContain("status=changed");
    expect(line).toContain("productsSeen=20");
    expect(line).toContain("productsNew=2");
    expect(line).toContain("pricesChanged=1");
    expect(line).toContain("discountsChanged=0");
    expect(line).toContain("productsRemoved=0");
    expect(line).toContain("periodicRechecks=0");
    expect(line).toContain("candidatesInspected=3");
    expect(line).toContain("filteredOut=1");
    expect(line).toContain("filterUnavailable=0");
    expect(line).toContain("filterNoCurrentPrice=0");
    expect(line).toContain("filterNoReferenceOrPrevious=1");
    expect(line).toContain("filterPriceNotLower=0");
    expect(line).toContain("filterBelowThreshold=0");
    expect(line).toContain("detailInspectionsDeferred=0");
    expect(line).toContain("aiVerifierCalls=2");
    expect(line).toContain("aiVerifierVerified=1");
    expect(line).toContain("aiVerifierUncertain=1");
    expect(line).toContain("aiVerifierInvalid=0");
    expect(line).toContain("aiVerifierUnavailable=0");
    expect(line).toContain("aiVerifierSkippedUnchanged=0");
    expect(line).toContain("aiVerifierRetryDeferred=0");
    expect(line).toContain("noIngestibleListing=0");
    expect(line).toContain("factualIngestionFailed=0");
    expect(line).toContain("manualTakeover=0");
    expect(line).toContain("dealCandidatesCreated=1");
    expect(line).toContain("dealsExpired=0");
    expect(line).toContain("durationMs=734");
  });

  it("reports discountsChanged and periodicRechecks — task's own required example line", () => {
    const line = formatDealWatchTargetLogLine(
      outcome({ productsSeen: 24, productsNew: 0, pricesChanged: 0, discountsChanged: 2, periodicRechecks: 3, candidatesInspected: 5 })
    );

    expect(line).toContain("productsSeen=24");
    expect(line).toContain("productsNew=0");
    expect(line).toContain("pricesChanged=0");
    expect(line).toContain("discountsChanged=2");
    expect(line).toContain("periodicRechecks=3");
    expect(line).toContain("candidatesInspected=5");
  });

  it("supports every V2 status, including not_watchable", () => {
    const line = formatDealWatchTargetLogLine(
      outcome({
        status: "not_watchable",
        productsSeen: 0,
        productsNew: 0,
        pricesChanged: 0,
        candidatesInspected: 0,
        filteredOut: 0,
        aiVerifierCalls: 0,
        dealCandidatesCreated: 0,
        reason: "URL reads as an informational/utility page",
      })
    );

    expect(line).toContain("status=not_watchable");
    expect(line).toContain("reason=URL reads as an informational/utility page");
  });

  it("includes the reason only when set", () => {
    const withoutReason = formatDealWatchTargetLogLine(outcome({ status: "unchanged" }));

    expect(withoutReason).not.toContain("reason=");
  });

  it("never contains a newline", () => {
    const line = formatDealWatchTargetLogLine(outcome({ status: "error", reason: "network_error" }));

    expect(line.includes("\n")).toBe(false);
  });

  it("(production-diagnosis follow-up, Test 11) reports aiVerifierRetryDeferred — the field the real production tick summary was missing entirely", () => {
    const line = formatDealWatchTargetLogLine(outcome({ aiVerifierCalls: 0, aiVerifierRetryDeferred: 1 }));

    expect(line).toContain("aiVerifierRetryDeferred=1");
  });

  it("reports the post-filter visibility counters even when zero — no silent, uncounted early exit", () => {
    const line = formatDealWatchTargetLogLine(outcome({ noIngestibleListing: 1, factualIngestionFailed: 1, manualTakeover: 1 }));

    expect(line).toContain("noIngestibleListing=1");
    expect(line).toContain("factualIngestionFailed=1");
    expect(line).toContain("manualTakeover=1");
  });

  it("(subrequest-exhaustion hardening follow-up) reports dealEvaluationsDeferred — distinct from detailInspectionsDeferred", () => {
    const line = formatDealWatchTargetLogLine(outcome({ detailInspectionsDeferred: 0, dealEvaluationsDeferred: 2 }));

    expect(line).toContain("detailInspectionsDeferred=0");
    expect(line).toContain("dealEvaluationsDeferred=2");
  });
});

describe("formatDealWatchTickSummaryLine — one aggregate line per tick", () => {
  it("is a single line summarizing the whole tick", () => {
    const line = formatDealWatchTickSummaryLine({
      checked: 3,
      unchanged: 1,
      baselined: 1,
      changed: 1,
      notWatchable: 0,
      errors: 0,
      productsSeen: 40,
      productsNew: 2,
      pricesChanged: 1,
      discountsChanged: 2,
      productsRemoved: 0,
      candidatesInspected: 3,
      filteredOut: 1,
      filterUnavailable: 0,
      filterNoCurrentPrice: 0,
      filterNoReferenceOrPrevious: 1,
      filterPriceNotLower: 0,
      filterBelowThreshold: 0,
      periodicRechecks: 1,
      detailInspectionsDeferred: 0,
      workBudgetReached: false,
      dealEvaluationsDeferred: 0,
      scheduledWorkBudgetReached: false,
      aiVerifierCalls: 2,
      aiVerifierVerified: 1,
      aiVerifierUncertain: 1,
      aiVerifierInvalid: 0,
      aiVerifierUnavailable: 0,
      aiVerifierSkippedUnchanged: 0,
      aiVerifierRetryDeferred: 1,
      noIngestibleListing: 0,
      factualIngestionFailed: 0,
      manualTakeover: 0,
      dealCandidatesCreated: 1,
      dealsExpired: 0,
      results: [],
    });

    expect(line.split("\n")).toHaveLength(1);
    expect(line).toContain("checked=3");
    expect(line).toContain("baselined=1");
    expect(line).toContain("notWatchable=0");
    expect(line).toContain("discountsChanged=2");
    expect(line).toContain("periodicRechecks=1");
    expect(line).toContain("filterNoReferenceOrPrevious=1");
    expect(line).toContain("detailInspectionsDeferred=0");
    expect(line).toContain("workBudgetReached=false");
    expect(line).toContain("dealEvaluationsDeferred=0");
    expect(line).toContain("scheduledWorkBudgetReached=false");
    expect(line).toContain("aiVerifierCalls=2");
    expect(line).toContain("aiVerifierRetryDeferred=1");
    expect(line).toContain("dealCandidatesCreated=1");
    expect(line).toContain("dealsExpired=0");
  });
});
