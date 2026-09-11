/**
 * Generic Website Retailer discovery, Tier 3 (task Part A) — the scheduled
 * pass for a retailer whose site has NO usable deal hub and NO usable
 * catalog page, but whose sitemap exposes valid product-detail URLs
 * (`discovered_pages.page_type = 'product'`). Server-only.
 *
 * Deliberately a SEPARATE, ADDITIVE pass from run-due-deal-watch-pages.ts
 * (Tier 1/2), not merged into that loop:
 *   - Tier 1/2 targets are HUBS to diff (checkDealWatchPage extracts
 *     product-card deltas from a page); a Tier 3 target IS the product
 *     page itself — there is nothing to diff, it goes straight to
 *     inspectFilterVerifyAndCreate (the EXACT SAME shared pipeline
 *     function Tier 1/2 already calls per delta/periodic candidate, now
 *     exported from process-watch-target.ts for this reuse — never a
 *     duplicated fetch/filter/verify/create chain).
 *   - Keeping this pass separate means Tier 1/2's own heavily-tuned,
 *     already-tested budget composition (run-due-deal-watch-pages.ts) is
 *     untouched by this addition — zero risk of Tier 3 regressing Tier
 *     1/2 behavior. This pass uses its OWN small, LOCAL budget instances
 *     (never shared with the hub pass's), bounded by its own small
 *     MAX_PRODUCT_FALLBACK_TARGETS_PER_TICK cap (config.ts) — a documented
 *     simplification: this pass's own subrequest cost is NOT additionally
 *     composed into the whole-invocation ScheduledInvocationBudget the way
 *     the hub pass's budgets are, since MAX_PRODUCT_FALLBACK_TARGETS_PER_TICK
 *     (3) already bounds it to a small, fixed worst case (at most 3 detail
 *     fetches + 3 possible AI evaluations per tick) — comparable to, not
 *     larger than, the hub pass's own MAX_DEAL_PRODUCT_RECHECKS_PER_TICK.
 *
 * Fair rotation across MANY retailers (task Part A section 4): the due
 * query spans every active web-crawl source's product-fallback pool at
 * once, ordered oldest-checked-first (due-product-fallback-targets.ts) —
 * the identical mechanism due-watch-targets.ts already relies on for hub
 * fairness. `inspectFilterVerifyAndCreate` already stamps the checked
 * row's OWN `last_checked_at` via its existing `markProductPageObserved`
 * call (periodic-recheck-repository.ts) — Tier 3 needs no separate
 * "mark checked" step, cursor column, or migration; the EXISTING
 * `discovered_pages.last_checked_at` column IS the rotation cursor.
 *
 * "Changed prices receive priority" (task's own "preferred behavior"): NOT
 * implemented as an accelerated requeue in this pass — doing so safely
 * would require either duplicating inspectFilterVerifyAndCreate's own
 * price-comparison logic here (which the task explicitly forbids: "Do not
 * duplicate product-detail ingestion logic") or changing that shared,
 * heavily-tested function's return contract, which risks the primary
 * Tier 1/2 hub pipeline for a Tier 3-only refinement. The oldest-checked-
 * first ordering alone still guarantees every pooled product eventually
 * gets rechecked (no starvation) — an honest, documented simplification,
 * not a silent gap.
 */

import "server-only";

import { createDeepSeekDealVerifier } from "@/ai/deal-verifier/deepseek-verifier";
import { createDebugSampleBudget } from "@/watcher/debug-sample-budget";
import { createDetailInspectionBudget } from "@/watcher/detail-inspection-budget";
import {
  loadDueProductFallbackTargets,
  type DueProductFallbackTarget,
} from "@/watcher/due-product-fallback-targets";
import { createExpensiveEvaluationBudget } from "@/watcher/expensive-evaluation-budget";
import { loadKnownListingPrices } from "@/watcher/known-listing-prices";
import { inspectFilterVerifyAndCreate, type ProcessWatchTargetResult } from "@/watcher/process-watch-target";

import { MAX_PRODUCT_FALLBACK_TARGETS_PER_TICK } from "@/watcher/config";

export interface ProductFallbackTargetOutcome {
  sourceSlug: string;
  url: string;
  candidatesInspected: number;
  candidatesFilteredOut: number;
  dealCandidatesCreated: number;
  dealsExpired: number;
}

export interface ProductFallbackTickSummary {
  checked: number;
  candidatesInspected: number;
  candidatesFilteredOut: number;
  dealCandidatesCreated: number;
  dealsExpired: number;
  results: ProductFallbackTargetOutcome[];
}

export type RunDueProductFallbackTargetsResult = { status: "ok"; summary: ProductFallbackTickSummary } | { status: "error" };

function emptyProcessResult(): ProcessWatchTargetResult {
  return {
    checkResult: { status: "unchanged", watchUrl: "", productsSeen: 0 },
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

async function processDueProductFallbackTarget(due: DueProductFallbackTarget): Promise<ProductFallbackTargetOutcome> {
  const verifier = createDeepSeekDealVerifier();
  const result = emptyProcessResult();
  const previousPrices = await loadKnownListingPrices([due.target.url]);

  await inspectFilterVerifyAndCreate(
    due.target.url,
    "delta",
    due.context,
    due.target.url,
    verifier,
    previousPrices.get(due.target.url) ?? null,
    result,
    createDebugSampleBudget(),
    createDebugSampleBudget(),
    createDetailInspectionBudget(),
    createDebugSampleBudget(),
    createDebugSampleBudget(),
    createExpensiveEvaluationBudget()
  );

  return {
    sourceSlug: due.context.sourceSlug,
    url: due.target.normalizedUrl,
    candidatesInspected: result.candidatesInspected,
    candidatesFilteredOut: result.candidatesFilteredOut,
    dealCandidatesCreated: result.dealCandidatesCreated,
    dealsExpired: result.dealsExpired,
  };
}

/**
 * Sequential, bounded loop — same "never concurrent, never throws, one
 * target's failure never stops the rest" posture as
 * runDueDealWatchPages/runQueuedManualCollections. One fixed, small tick
 * cap (MAX_PRODUCT_FALLBACK_TARGETS_PER_TICK) — no wall-clock budget of
 * its own, since 3 sequential product-detail fetches is already a tiny,
 * predictable unit of work (comparable to a single hub's own periodic
 * recheck allowance).
 */
export async function runDueProductFallbackTargets(now: Date = new Date()): Promise<RunDueProductFallbackTargetsResult> {
  const dueTargets = await loadDueProductFallbackTargets(now, MAX_PRODUCT_FALLBACK_TARGETS_PER_TICK);
  const results: ProductFallbackTargetOutcome[] = [];

  for (const due of dueTargets) {
    try {
      results.push(await processDueProductFallbackTarget(due));
    } catch (error) {
      console.error("[watcher] processDueProductFallbackTarget threw unexpectedly:", error);
      results.push({
        sourceSlug: due.context.sourceSlug,
        url: due.target.normalizedUrl,
        candidatesInspected: 0,
        candidatesFilteredOut: 0,
        dealCandidatesCreated: 0,
        dealsExpired: 0,
      });
    }
  }

  const summary = results.reduce<ProductFallbackTickSummary>(
    (acc, result) => {
      acc.candidatesInspected += result.candidatesInspected;
      acc.candidatesFilteredOut += result.candidatesFilteredOut;
      acc.dealCandidatesCreated += result.dealCandidatesCreated;
      acc.dealsExpired += result.dealsExpired;

      return acc;
    },
    { checked: results.length, candidatesInspected: 0, candidatesFilteredOut: 0, dealCandidatesCreated: 0, dealsExpired: 0, results }
  );

  return { status: "ok", summary };
}
