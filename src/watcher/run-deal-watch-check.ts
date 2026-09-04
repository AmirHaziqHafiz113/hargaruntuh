/**
 * runDealWatchCheck — checks EVERY watch page for one retailer source, in
 * one call: `loadWatchTargets(dataSourceId)` -> processOneWatchTarget()
 * per page -> aggregate summary.
 *
 * Server-only. This is the per-SOURCE entry point (e.g. a future "check
 * this retailer's deal pages now" admin action) — the scheduler's own
 * per-tick pass (src/operations/scheduler/run-due-deal-watch-pages.ts)
 * calls processOneWatchTarget() directly instead, since it needs to
 * interleave due targets ACROSS different retailers in one shared,
 * budget-capped loop, not exhaust one source's full page list before
 * moving to the next.
 *
 * Step 1: handoff-to-ingestion and website `deals` candidate creation now
 * both happen INSIDE processOneWatchTarget() (per-candidate, AI-verifier-
 * gated — see src/deals/website-candidate.ts) — this module no longer
 * collects listings to hand off itself, it only aggregates the typed
 * AI-verifier/candidate counters processOneWatchTarget() already reports.
 */

import "server-only";

import { createDeepSeekDealVerifier } from "@/ai/deal-verifier/deepseek-verifier";
import type { DealVerifier } from "@/ai/deal-verifier/types";

import { processOneWatchTarget } from "./process-watch-target";
import type { DealWatchRetailerContext } from "./types";
import { loadWatchTargets } from "./watch-page-repository";

export interface RunDealWatchCheckOptions {
  /** Defaults to createDeepSeekDealVerifier() — see src/ai/deal-verifier/deepseek-verifier.ts. Overridable so a test double can be substituted without touching this orchestration. */
  verifier?: DealVerifier;
}

export interface DealWatchCheckSummary {
  watchPagesChecked: number;
  watchPagesChanged: number;
  /** First-ever checks that established a baseline (task item 5) — never counted as "changed". */
  watchPagesBaselined: number;
  /** Disqualified this check (task item 2/3) — flipped to page_type='other', never selected as a watch target again. */
  watchPagesNotWatchable: number;
  candidatesInspected: number;
  /** Failed deal-filter.ts's cheap deterministic screen — never reached the AI verifier. */
  candidatesFilteredOut: number;
  /** Rejection-reason breakdown of candidatesFilteredOut — see src/watcher/deal-filter.ts's DealFilterRejectionReason. */
  filterUnavailable: number;
  filterNoCurrentPrice: number;
  filterNoReferenceOrPrevious: number;
  filterPriceNotLower: number;
  filterBelowThreshold: number;
  /** Of candidatesInspected, how many came from the BOUNDED PERIODIC RECHECK fallback (task item 4/6) rather than an explicit new/price/discount delta. */
  periodicRechecks: number;
  /** CPU-limit hardening follow-up — candidates selected but never fetched because processOneWatchTarget's own (per-call, default) DetailInspectionBudget was exhausted for that watch page. */
  detailInspectionsDeferred: number;
  /** Subrequest-exhaustion hardening follow-up — see process-watch-target.ts's ProcessWatchTargetResult for exactly what this counts. */
  dealEvaluationsDeferred: number;
  aiVerifierCalls: number;
  aiVerifierVerified: number;
  aiVerifierUncertain: number;
  aiVerifierInvalid: number;
  aiVerifierUnavailable: number;
  /** Verifier-hardening follow-up Part 6/14 — see process-watch-target.ts's own doc. */
  aiVerifierSkippedUnchanged: number;
  /** Verifier-hardening follow-up 2 — see process-watch-target.ts's own doc. */
  aiVerifierRetryDeferred: number;
  /** Production-diagnosis follow-up (post-filter visibility gap) — see process-watch-target.ts's ProcessWatchTargetResult for exactly what each counts. */
  noIngestibleListing: number;
  factualIngestionFailed: number;
  manualTakeover: number;
  /** Website deal candidates created/refreshed across every watch page this source has. */
  dealCandidatesCreated: number;
  /** Part 21/23/32: existing candidate/active deals expired across every watch page this source has, because a fresh detail-page observation no longer supported them. */
  dealsExpired: number;
}

function emptySummary(): DealWatchCheckSummary {
  return {
    watchPagesChecked: 0,
    watchPagesChanged: 0,
    watchPagesBaselined: 0,
    watchPagesNotWatchable: 0,
    candidatesInspected: 0,
    candidatesFilteredOut: 0,
    filterUnavailable: 0,
    filterNoCurrentPrice: 0,
    filterNoReferenceOrPrevious: 0,
    filterPriceNotLower: 0,
    filterBelowThreshold: 0,
    periodicRechecks: 0,
    detailInspectionsDeferred: 0,
    dealEvaluationsDeferred: 0,
    aiVerifierCalls: 0,
    aiVerifierVerified: 0,
    aiVerifierUncertain: 0,
    aiVerifierInvalid: 0,
    aiVerifierUnavailable: 0,
    aiVerifierSkippedUnchanged: 0,
    aiVerifierRetryDeferred: 0,
    noIngestibleListing: 0,
    factualIngestionFailed: 0,
    manualTakeover: 0,
    dealCandidatesCreated: 0,
    dealsExpired: 0,
  };
}

export async function runDealWatchCheck(
  context: DealWatchRetailerContext,
  options: RunDealWatchCheckOptions = {}
): Promise<DealWatchCheckSummary> {
  const verifier = options.verifier ?? createDeepSeekDealVerifier();
  const summary = emptySummary();

  const targets = await loadWatchTargets(context.dataSourceId);

  for (const target of targets) {
    summary.watchPagesChecked += 1;

    const result = await processOneWatchTarget(context, target, verifier);

    if (result.checkResult.status === "changed") {
      summary.watchPagesChanged += 1;
    } else if (result.checkResult.status === "baseline") {
      summary.watchPagesBaselined += 1;
    } else if (result.checkResult.status === "not_watchable") {
      summary.watchPagesNotWatchable += 1;
    }

    summary.candidatesInspected += result.candidatesInspected;
    summary.candidatesFilteredOut += result.candidatesFilteredOut;
    summary.filterUnavailable += result.filterUnavailable;
    summary.filterNoCurrentPrice += result.filterNoCurrentPrice;
    summary.filterNoReferenceOrPrevious += result.filterNoReferenceOrPrevious;
    summary.filterPriceNotLower += result.filterPriceNotLower;
    summary.filterBelowThreshold += result.filterBelowThreshold;
    summary.periodicRechecks += result.periodicRechecks;
    summary.detailInspectionsDeferred += result.detailInspectionsDeferred;
    summary.dealEvaluationsDeferred += result.dealEvaluationsDeferred ?? 0;
    summary.aiVerifierCalls += result.aiVerifierCalls;
    summary.aiVerifierVerified += result.aiVerifierVerified;
    summary.aiVerifierUncertain += result.aiVerifierUncertain;
    summary.aiVerifierInvalid += result.aiVerifierInvalid;
    summary.aiVerifierUnavailable += result.aiVerifierUnavailable;
    summary.aiVerifierSkippedUnchanged += result.aiVerifierSkippedUnchanged ?? 0;
    summary.aiVerifierRetryDeferred += result.aiVerifierRetryDeferred ?? 0;
    summary.noIngestibleListing += result.noIngestibleListing ?? 0;
    summary.factualIngestionFailed += result.factualIngestionFailed ?? 0;
    summary.manualTakeover += result.manualTakeover ?? 0;
    summary.dealCandidatesCreated += result.dealCandidatesCreated;
    summary.dealsExpired += result.dealsExpired;
  }

  return summary;
}
