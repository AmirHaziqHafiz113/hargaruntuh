/**
 * Pure, safe-to-log formatting for the deal-watcher scheduler pass (task
 * item 12: "concise structured logs per target... This should replace
 * ambiguity like: changed linksAdded=0 candidatesInspected=0"). No
 * database, no network — mirrors log-summary.ts's own "pure formatter,
 * caller logs it" split.
 *
 * One line per TARGET (formatDealWatchTargetLogLine) plus one aggregate
 * line per TICK (formatDealWatchTickSummaryLine) — never per-link,
 * per-price, or any other sub-page-level detail. Never logs raw HTML,
 * a stack trace, or source configuration/credentials.
 *
 * Step 1 Part 32/33: `handedOff` (a whole-tick batch count that no longer
 * exists — handoff now happens per-candidate inside
 * src/deals/website-candidate.ts) is replaced by the AI-verifier outcome
 * counters (aiVerifierCalls/Verified/Uncertain/Invalid/Unavailable) and
 * dealCandidatesCreated — the DeepSeek client's OWN call-level log
 * (src/ai/deepseek/client.ts) already captures aiProvider/aiModel/
 * promptTokens/completionTokens/latencyMs per call; this line stays a
 * PIPELINE-level aggregate, never a raw AI response or prompt.
 */

import type { DealWatchTargetOutcome, DealWatchTickSummary } from "./run-due-deal-watch-pages";

export function formatDealWatchTargetLogLine(outcome: DealWatchTargetOutcome): string {
  const base =
    `[watcher] source=${outcome.sourceSlug} url=${outcome.watchUrl} status=${outcome.status} ` +
    `productsSeen=${outcome.productsSeen} productsNew=${outcome.productsNew} pricesChanged=${outcome.pricesChanged} ` +
    `discountsChanged=${outcome.discountsChanged} productsRemoved=${outcome.productsRemoved} ` +
    `periodicRechecks=${outcome.periodicRechecks} detailInspectionsDeferred=${outcome.detailInspectionsDeferred} ` +
    `dealEvaluationsDeferred=${outcome.dealEvaluationsDeferred} ` +
    `candidatesInspected=${outcome.candidatesInspected} ` +
    `filteredOut=${outcome.filteredOut} filterUnavailable=${outcome.filterUnavailable} ` +
    `filterNoCurrentPrice=${outcome.filterNoCurrentPrice} ` +
    `filterNoReferenceOrPrevious=${outcome.filterNoReferenceOrPrevious} filterPriceNotLower=${outcome.filterPriceNotLower} ` +
    `filterBelowThreshold=${outcome.filterBelowThreshold} aiVerifierCalls=${outcome.aiVerifierCalls} ` +
    `aiVerifierVerified=${outcome.aiVerifierVerified} aiVerifierUncertain=${outcome.aiVerifierUncertain} ` +
    `aiVerifierInvalid=${outcome.aiVerifierInvalid} aiVerifierUnavailable=${outcome.aiVerifierUnavailable} ` +
    `aiVerifierSkippedUnchanged=${outcome.aiVerifierSkippedUnchanged} aiVerifierRetryDeferred=${outcome.aiVerifierRetryDeferred} ` +
    `noIngestibleListing=${outcome.noIngestibleListing} factualIngestionFailed=${outcome.factualIngestionFailed} ` +
    `manualTakeover=${outcome.manualTakeover} ` +
    `dealCandidatesCreated=${outcome.dealCandidatesCreated} dealsExpired=${outcome.dealsExpired} durationMs=${outcome.durationMs}`;

  return outcome.reason ? `${base} reason=${outcome.reason}` : base;
}

export function formatDealWatchStartLogLine(sourceSlug: string, watchUrl: string): string {
  return `[watcher] start source=${sourceSlug} url=${watchUrl}`;
}

export function formatDealWatchTickSummaryLine(summary: DealWatchTickSummary): string {
  return (
    `Cheapskit deal watcher: checked=${summary.checked} unchanged=${summary.unchanged} baselined=${summary.baselined} ` +
    `changed=${summary.changed} notWatchable=${summary.notWatchable} errors=${summary.errors} ` +
    `productsSeen=${summary.productsSeen} productsNew=${summary.productsNew} pricesChanged=${summary.pricesChanged} ` +
    `discountsChanged=${summary.discountsChanged} productsRemoved=${summary.productsRemoved} ` +
    `periodicRechecks=${summary.periodicRechecks} detailInspectionsDeferred=${summary.detailInspectionsDeferred} ` +
    `workBudgetReached=${summary.workBudgetReached} dealEvaluationsDeferred=${summary.dealEvaluationsDeferred} ` +
    `scheduledWorkBudgetReached=${summary.scheduledWorkBudgetReached} candidatesInspected=${summary.candidatesInspected} ` +
    `filteredOut=${summary.filteredOut} filterUnavailable=${summary.filterUnavailable} ` +
    `filterNoCurrentPrice=${summary.filterNoCurrentPrice} ` +
    `filterNoReferenceOrPrevious=${summary.filterNoReferenceOrPrevious} filterPriceNotLower=${summary.filterPriceNotLower} ` +
    `filterBelowThreshold=${summary.filterBelowThreshold} aiVerifierCalls=${summary.aiVerifierCalls} ` +
    `aiVerifierVerified=${summary.aiVerifierVerified} aiVerifierUncertain=${summary.aiVerifierUncertain} ` +
    `aiVerifierInvalid=${summary.aiVerifierInvalid} aiVerifierUnavailable=${summary.aiVerifierUnavailable} ` +
    `aiVerifierSkippedUnchanged=${summary.aiVerifierSkippedUnchanged} aiVerifierRetryDeferred=${summary.aiVerifierRetryDeferred} ` +
    `noIngestibleListing=${summary.noIngestibleListing} factualIngestionFailed=${summary.factualIngestionFailed} ` +
    `manualTakeover=${summary.manualTakeover} ` +
    `dealCandidatesCreated=${summary.dealCandidatesCreated} dealsExpired=${summary.dealsExpired}`
  );
}
