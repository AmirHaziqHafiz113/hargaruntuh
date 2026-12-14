/**
 * Turns the existing verification report of a finished run into a DiscoveryOutcome — the learning signal.
 *
 * Operational vs commercial is the important split (the verification report mixes both):
 *   activated                    -> strong positive
 *   weak_or_rejected             -> modest negative (a verdict was reached; the product was not good)
 *   insufficient_market_evidence -> an evidence-COVERAGE problem; never read as "no demand"
 *   deferred_budget / ai_unavailable / failed -> operational: they neither reward nor punish the target
 * A run in which NOTHING was commercially concluded (every candidate operational, or nothing persisted)
 * is `kind: "operational"` when it failed to evaluate anything, else `evaluated`.
 */

import type { ApifyShopeeVerificationReport } from "@/shopee/apify-verification-report";

import type { DiscoveryOutcome } from "./types";

export function buildDiscoveryOutcome(
  report: ApifyShopeeVerificationReport | null,
  persistedListingIds: readonly string[],
  dealScores: readonly number[] = []
): DiscoveryOutcome {
  if (report === null) {
    return {
      kind: "operational",
      result: "failed",
      persisted: persistedListingIds.length,
      eligible: 0,
      verified: 0,
      activated: 0,
      weakOrRejected: 0,
      insufficientMarketEvidence: 0,
      operational: 1,
      listingIds: [...persistedListingIds],
      dealScores: [],
    };
  }

  const { counts } = report;
  const operational = counts.deferredBudgetUpfront + counts.deferredBudgetMidRun + counts.aiUnavailable + counts.failed;
  const verified = counts.weakOrRejected + counts.insufficientMarketEvidence + report.activated + counts.alreadyActive;

  // "Evaluated": the search produced a real answer — at least one verdict, or nothing operational went wrong
  // (including the cheap, genuine answer "nothing usable was found"). A search whose only trace is
  // operational trouble says nothing about the target.
  const evaluated = verified > 0 || operational === 0;

  // Price-intelligence signals: how VERIFIABLE this target's products are (coverage), not how popular they are.
  const withIntelligence = (report.candidates ?? []).filter((candidate) => candidate.intelligence !== undefined);
  const covered = withIntelligence.filter((candidate) => candidate.intelligence!.confidence === "MEDIUM" || candidate.intelligence!.confidence === "HIGH").length;
  const highConfidence = withIntelligence.filter(
    (candidate) => candidate.intelligence!.safeForAutomatedActivation && (candidate.intelligence!.dealConfidence === "HIGH" || candidate.intelligence!.dealConfidence === "VERY_HIGH")
  ).length;
  const historicalLow = withIntelligence.filter((candidate) => ["new_historical_low", "new_90d_low", "near_90d_low"].includes(candidate.intelligence!.historicalPosition)).length;

  return {
    kind: evaluated ? "evaluated" : "operational",
    result: report.result,
    persisted: counts.persisted,
    eligible: counts.eligible,
    verified,
    activated: report.activated,
    weakOrRejected: counts.weakOrRejected,
    insufficientMarketEvidence: counts.insufficientMarketEvidence,
    operational,
    listingIds: [...persistedListingIds],
    dealScores: [...dealScores],
    ...(withIntelligence.length > 0 ? { intelligence: { candidates: withIntelligence.length, covered, highConfidence, historicalLow } } : {}),
  };
}
