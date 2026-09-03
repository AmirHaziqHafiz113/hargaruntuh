/**
 * The deal-watcher scheduler pass — the one entry point a Cloudflare
 * Cron Trigger tick calls to advance the continuous deal watcher
 * (src/watcher/*). Server-only.
 *
 *   loadDueWatchTargets() -> processOneWatchTarget() per due target,
 *   oldest-due-first, sequentially, bounded by BOTH MAX_WATCH_PAGES_PER_TICK
 *   and WATCHER_WORK_BUDGET_MS (config.ts) -> typed per-target + aggregate
 *   summary.
 *
 * Deliberately mirrors run-queued-manual-collections.ts's own shape: a
 * bounded, budget-checked loop over a due-ordered candidate list, never
 * concurrent fetches, never throws (every failure mode is caught and
 * surfaced as a typed outcome). The one structural difference: due watch
 * targets can belong to DIFFERENT retailers within the same tick (the
 * due query spans every active web-crawl source at once), so this pass
 * calls processOneWatchTarget() directly per target rather than
 * runDealWatchCheck() (which exhausts one source's full watch-page list
 * before returning) — see process-watch-target.ts's own doc.
 *
 * NEVER invokes the 50-page batch collector (collectProductPreview /
 * collectProductPageChunk) — this pass's only product-page fetches are the
 * bounded, delta-only ones processOneWatchTarget() itself performs via
 * inspectCandidateProductPage.
 *
 * Step 1: handoff-to-ingestion and website `deals` candidate creation now
 * both happen INSIDE processOneWatchTarget() (via
 * src/deals/website-candidate.ts, per-candidate, gated on a real DeepSeek
 * DealVerifier call) — this pass no longer collects `handedOffListings`
 * and calls handOffDealWatchCandidates() itself; it only aggregates the
 * typed per-target AI-verifier counters processOneWatchTarget() already
 * reports.
 *
 * V2 note (WATCHER V2 — qualified deal hubs + product-card change
 * detection): once a page is disqualified (`not_watchable`), due-watch-targets.ts's
 * own `page_type = 'sale'` query naturally stops selecting it on every
 * later tick — this pass does not need to remember/skip anything itself.
 */

import "server-only";

import { createDeepSeekDealVerifier } from "@/ai/deal-verifier/deepseek-verifier";
import { createDebugSampleBudget, type DebugSampleBudget } from "@/watcher/debug-sample-budget";
import { loadDueWatchTargets, type DueWatchTarget } from "@/watcher/due-watch-targets";
import { processOneWatchTarget } from "@/watcher/process-watch-target";

import { MAX_WATCH_PAGES_PER_TICK, WATCHER_WORK_BUDGET_MS } from "./config";
import { formatDealWatchStartLogLine, formatDealWatchTargetLogLine } from "./deal-watch-log-summary";

export type DealWatchTargetStatus = "unchanged" | "baseline" | "changed" | "not_watchable" | "error";

/**
 * Task item 12: replaces the old, ambiguous "changed linksAdded=0
 * candidatesInspected=0" summary with what a production reader actually
 * needs to know happened to ONE target this check.
 */
export interface DealWatchTargetOutcome {
  sourceSlug: string;
  watchUrl: string;
  status: DealWatchTargetStatus;
  /** Distinct product-card signals found on the page this check (0 for not_watchable/error, since the page was never fully processed). */
  productsSeen: number;
  productsNew: number;
  pricesChanged: number;
  /** Known, still-present product URLs whose card-local discount% differs from the last observed value (task item 7C / v3 fingerprint) — the fix for a price-hidden deal hub (e.g. Senheng, whose cards carry no parseable price at all). */
  discountsChanged: number;
  productsRemoved: number;
  candidatesInspected: number;
  filteredOut: number;
  /**
   * Rejection-reason breakdown of filteredOut (production-diagnosis
   * follow-up) — see src/watcher/deal-filter.ts's DealFilterRejectionReason
   * for exactly what each counts. Always sums to filteredOut.
   */
  filterNoCurrentPrice: number;
  filterNoReferenceOrPrevious: number;
  filterPriceNotLower: number;
  filterBelowThreshold: number;
  /** Of candidatesInspected, how many came from the BOUNDED PERIODIC RECHECK fallback (task item 4/6) rather than an explicit new/price/discount delta — always <= MAX_DEAL_PRODUCT_RECHECKS_PER_TICK. */
  periodicRechecks: number;
  /** Step 1 Part 32 observability. */
  aiVerifierCalls: number;
  aiVerifierVerified: number;
  aiVerifierUncertain: number;
  aiVerifierInvalid: number;
  aiVerifierUnavailable: number;
  dealCandidatesCreated: number;
  /** Part 21/23/32: existing candidate/active deals expired this check because a fresh detail-page observation no longer supported them. */
  dealsExpired: number;
  durationMs: number;
  /** Set for status === "error" (safeFetchText's own short reason, or "snapshot_lookup_failed"/"unexpected_error") OR status === "not_watchable" (assessDealWatchTarget's own reason). */
  reason?: string;
}

export interface DealWatchTickSummary {
  checked: number;
  unchanged: number;
  baselined: number;
  changed: number;
  notWatchable: number;
  errors: number;
  productsSeen: number;
  productsNew: number;
  pricesChanged: number;
  discountsChanged: number;
  productsRemoved: number;
  candidatesInspected: number;
  filteredOut: number;
  filterNoCurrentPrice: number;
  filterNoReferenceOrPrevious: number;
  filterPriceNotLower: number;
  filterBelowThreshold: number;
  periodicRechecks: number;
  aiVerifierCalls: number;
  aiVerifierVerified: number;
  aiVerifierUncertain: number;
  aiVerifierInvalid: number;
  aiVerifierUnavailable: number;
  dealCandidatesCreated: number;
  dealsExpired: number;
  results: DealWatchTargetOutcome[];
}

export type RunDueDealWatchPagesResult = { status: "ok"; summary: DealWatchTickSummary } | { status: "error" };

function emptyOutcome(due: DueWatchTarget, status: DealWatchTargetStatus, durationMs: number, reason?: string): DealWatchTargetOutcome {
  return {
    sourceSlug: due.context.sourceSlug,
    watchUrl: due.target.normalizedUrl,
    status,
    productsSeen: 0,
    productsNew: 0,
    pricesChanged: 0,
    discountsChanged: 0,
    productsRemoved: 0,
    candidatesInspected: 0,
    filteredOut: 0,
    filterNoCurrentPrice: 0,
    filterNoReferenceOrPrevious: 0,
    filterPriceNotLower: 0,
    filterBelowThreshold: 0,
    periodicRechecks: 0,
    aiVerifierCalls: 0,
    aiVerifierVerified: 0,
    aiVerifierUncertain: 0,
    aiVerifierInvalid: 0,
    aiVerifierUnavailable: 0,
    dealCandidatesCreated: 0,
    dealsExpired: 0,
    durationMs,
    ...(reason ? { reason } : {}),
  };
}

async function processDueTarget(due: DueWatchTarget, sampleBudget: DebugSampleBudget): Promise<DealWatchTargetOutcome> {
  console.log(formatDealWatchStartLogLine(due.context.sourceSlug, due.target.normalizedUrl));

  const startedAt = Date.now();
  // Real DeepSeek DealVerifier every tick (Part 3) — degrades gracefully
  // (never crashes the scheduler) when DEEPSEEK_API_KEY is absent or the
  // call fails, exactly like the AI Retailer Scout it mirrors (Part 14).
  const verifier = createDeepSeekDealVerifier();
  const result = await processOneWatchTarget(due.context, due.target, verifier, sampleBudget);
  const durationMs = Date.now() - startedAt;

  const { checkResult } = result;

  let outcome: DealWatchTargetOutcome;

  switch (checkResult.status) {
    case "unchanged":
      // Periodic recheck (task item 4) still runs on an unchanged
      // fingerprint — the exact gap it exists to close — so, unlike V2,
      // this branch is NOT necessarily all-zero anymore.
      outcome = emptyOutcome(due, "unchanged", durationMs);
      outcome.productsSeen = checkResult.productsSeen;
      outcome.candidatesInspected = result.candidatesInspected;
      outcome.filteredOut = result.candidatesFilteredOut;
      outcome.filterNoCurrentPrice = result.filterNoCurrentPrice;
      outcome.filterNoReferenceOrPrevious = result.filterNoReferenceOrPrevious;
      outcome.filterPriceNotLower = result.filterPriceNotLower;
      outcome.filterBelowThreshold = result.filterBelowThreshold;
      outcome.periodicRechecks = result.periodicRechecks;
      outcome.aiVerifierCalls = result.aiVerifierCalls;
      outcome.aiVerifierVerified = result.aiVerifierVerified;
      outcome.aiVerifierUncertain = result.aiVerifierUncertain;
      outcome.aiVerifierInvalid = result.aiVerifierInvalid;
      outcome.aiVerifierUnavailable = result.aiVerifierUnavailable;
      outcome.dealCandidatesCreated = result.dealCandidatesCreated;
      outcome.dealsExpired = result.dealsExpired;
      break;
    case "baseline":
      outcome = emptyOutcome(due, "baseline", durationMs);
      outcome.productsSeen = checkResult.productsSeen;
      break;
    case "not_watchable":
      outcome = emptyOutcome(due, "not_watchable", durationMs, checkResult.reason);
      break;
    case "error":
      outcome = emptyOutcome(due, "error", durationMs, checkResult.reason);
      break;
    case "changed":
      outcome = {
        sourceSlug: due.context.sourceSlug,
        watchUrl: due.target.normalizedUrl,
        status: "changed",
        productsSeen: checkResult.productsSeen,
        productsNew: checkResult.newUrls.length,
        pricesChanged: checkResult.priceChangedUrls.length,
        discountsChanged: checkResult.discountChangedUrls.length,
        productsRemoved: checkResult.removedUrls.length,
        candidatesInspected: result.candidatesInspected,
        filteredOut: result.candidatesFilteredOut,
        filterNoCurrentPrice: result.filterNoCurrentPrice,
        filterNoReferenceOrPrevious: result.filterNoReferenceOrPrevious,
        filterPriceNotLower: result.filterPriceNotLower,
        filterBelowThreshold: result.filterBelowThreshold,
        periodicRechecks: result.periodicRechecks,
        aiVerifierCalls: result.aiVerifierCalls,
        aiVerifierVerified: result.aiVerifierVerified,
        aiVerifierUncertain: result.aiVerifierUncertain,
        aiVerifierInvalid: result.aiVerifierInvalid,
        aiVerifierUnavailable: result.aiVerifierUnavailable,
        dealCandidatesCreated: result.dealCandidatesCreated,
        dealsExpired: result.dealsExpired,
        durationMs,
      };
      break;
  }

  console.log(formatDealWatchTargetLogLine(outcome));

  return outcome;
}

function summarize(results: DealWatchTargetOutcome[]): DealWatchTickSummary {
  const summary: DealWatchTickSummary = {
    checked: results.length,
    unchanged: 0,
    baselined: 0,
    changed: 0,
    notWatchable: 0,
    errors: 0,
    productsSeen: 0,
    productsNew: 0,
    pricesChanged: 0,
    discountsChanged: 0,
    productsRemoved: 0,
    candidatesInspected: 0,
    filteredOut: 0,
    filterNoCurrentPrice: 0,
    filterNoReferenceOrPrevious: 0,
    filterPriceNotLower: 0,
    filterBelowThreshold: 0,
    periodicRechecks: 0,
    aiVerifierCalls: 0,
    aiVerifierVerified: 0,
    aiVerifierUncertain: 0,
    aiVerifierInvalid: 0,
    aiVerifierUnavailable: 0,
    dealCandidatesCreated: 0,
    dealsExpired: 0,
    results,
  };

  for (const result of results) {
    switch (result.status) {
      case "unchanged":
        summary.unchanged += 1;
        break;
      case "baseline":
        summary.baselined += 1;
        break;
      case "changed":
        summary.changed += 1;
        break;
      case "not_watchable":
        summary.notWatchable += 1;
        break;
      case "error":
        summary.errors += 1;
        break;
    }

    summary.productsSeen += result.productsSeen;
    summary.productsNew += result.productsNew;
    summary.pricesChanged += result.pricesChanged;
    summary.discountsChanged += result.discountsChanged;
    summary.productsRemoved += result.productsRemoved;
    summary.candidatesInspected += result.candidatesInspected;
    summary.filteredOut += result.filteredOut;
    summary.filterNoCurrentPrice += result.filterNoCurrentPrice;
    summary.filterNoReferenceOrPrevious += result.filterNoReferenceOrPrevious;
    summary.filterPriceNotLower += result.filterPriceNotLower;
    summary.filterBelowThreshold += result.filterBelowThreshold;
    summary.periodicRechecks += result.periodicRechecks;
    summary.aiVerifierCalls += result.aiVerifierCalls;
    summary.aiVerifierVerified += result.aiVerifierVerified;
    summary.aiVerifierUncertain += result.aiVerifierUncertain;
    summary.aiVerifierInvalid += result.aiVerifierInvalid;
    summary.aiVerifierUnavailable += result.aiVerifierUnavailable;
    summary.dealCandidatesCreated += result.dealCandidatesCreated;
    summary.dealsExpired += result.dealsExpired;
  }

  return summary;
}

/**
 * Sequential, budget-checked loop — see this module's own doc. Both caps
 * are checked BEFORE starting a new target's check, never used to
 * interrupt one already in flight (same authoritative-budget posture as
 * WEBSITE_WORK_BUDGET_MS's own doc in config.ts). One target's failure
 * (a caught, typed "error" outcome — processOneWatchTarget/
 * checkDealWatchPage never throw) never stops the loop over the remaining
 * due targets.
 */
export async function runDueDealWatchPages(now: Date = new Date()): Promise<RunDueDealWatchPagesResult> {
  const dueTargets = await loadDueWatchTargets(now, MAX_WATCH_PAGES_PER_TICK);
  const results: DealWatchTargetOutcome[] = [];
  const tickStartedAt = Date.now();
  // ONE sample budget shared across every due target THIS TICK (production-
  // diagnosis follow-up, Part 3) — at most MAX_FILTER_REJECTION_SAMPLES_PER_TICK
  // "[deal-filter] rejected" debug samples per invocation, never per target.
  const sampleBudget = createDebugSampleBudget();

  for (const due of dueTargets) {
    if (results.length >= MAX_WATCH_PAGES_PER_TICK || Date.now() - tickStartedAt >= WATCHER_WORK_BUDGET_MS) {
      break;
    }

    try {
      results.push(await processDueTarget(due, sampleBudget));
    } catch (error) {
      // processOneWatchTarget/checkDealWatchPage are documented to never
      // throw — defensive backstop only, mirroring the same defensive
      // catch every other scheduler pass in this codebase has around its
      // own per-item work.
      console.error("[watcher] processDueTarget threw unexpectedly:", error);
      results.push(emptyOutcome(due, "error", 0, "unexpected_error"));
    }
  }

  return { status: "ok", summary: summarize(results) };
}
