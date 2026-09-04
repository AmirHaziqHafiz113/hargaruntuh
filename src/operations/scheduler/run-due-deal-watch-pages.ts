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
 * Step 1: factual-observation persistence and website `deals` candidate
 * creation now both happen INSIDE processOneWatchTarget() (via
 * src/deals/website-candidate.ts, per-candidate, gated on a real DeepSeek
 * DealVerifier call) — this pass never touches the database itself, it
 * only aggregates the typed per-target AI-verifier/persistence counters
 * processOneWatchTarget() already reports. Persistence goes through
 * src/ingestion/observe-listing.ts's persistNormalizedListingObservation(),
 * never runIngestion()/`import_runs` — a continuous per-product watcher
 * observation is not a batch import (ingestion-orchestration boundary
 * follow-up).
 *
 * V2 note (WATCHER V2 — qualified deal hubs + product-card change
 * detection): once a page is disqualified (`not_watchable`), due-watch-targets.ts's
 * own `page_type = 'sale'` query naturally stops selecting it on every
 * later tick — this pass does not need to remember/skip anything itself.
 *
 * Subrequest-exhaustion hardening follow-up: this pass shares its OWN
 * ExpensiveEvaluationBudget (expensive-evaluation-budget.ts) across every
 * due target this tick, separate from detailInspectionBudget — Cloudflare's
 * "Too many subrequests" limit is about EXTERNAL calls (Supabase + DeepSeek),
 * not CPU, and a filter-passing candidate's persist+AI+save+deal-write chain
 * costs far more of those than its own detail-page fetch does. This pass
 * still runs BEFORE runDueWebsiteDealVerifications()/runDueSources()/
 * monitoring/social in the same scheduled invocation (cloudflare-scheduled-
 * handler.ts) — a small, fixed reservation here is what keeps this pass
 * from ever exhausting the WHOLE invocation's shared subrequest capacity
 * before those later passes get their own turn.
 */

import "server-only";

import { createDeepSeekDealVerifier } from "@/ai/deal-verifier/deepseek-verifier";
import { createDebugSampleBudget, type DebugSampleBudget } from "@/watcher/debug-sample-budget";
import { createDetailInspectionBudget, type DetailInspectionBudget } from "@/watcher/detail-inspection-budget";
import { loadDueWatchTargets, type DueWatchTarget } from "@/watcher/due-watch-targets";
import { createExpensiveEvaluationBudget, type ExpensiveEvaluationBudget } from "@/watcher/expensive-evaluation-budget";
import { processOneWatchTarget } from "@/watcher/process-watch-target";

import { MAX_WATCH_PAGES_PER_TICK, WATCHER_WORK_BUDGET_MS } from "./config";
import { formatDealWatchStartLogLine, formatDealWatchTargetLogLine } from "./deal-watch-log-summary";
import {
  createScheduledInvocationBudget,
  PRODUCT_DETAIL_FETCH_RESERVATION,
  WATCH_PAGE_CHECK_RESERVATION,
  WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST,
  type ScheduledInvocationBudget,
} from "./scheduled-invocation-budget";

/**
 * Composes the LOCAL, per-tick ExpensiveEvaluationBudget (watcher.ts's own
 * count cap) with the SHARED, whole-invocation ScheduledInvocationBudget
 * (subrequest-exhaustion hardening, whole-invocation follow-up) into ONE
 * object satisfying the exact SAME ExpensiveEvaluationBudget contract —
 * website-candidate.ts and process-watch-target.ts need ZERO changes to
 * respect the shared budget, since from their point of view this is just
 * "the" expensiveWorkBudget: an evaluation is only ever admitted when BOTH
 * the local per-tick count AND the shared cross-stage subrequest capacity
 * allow it, and recordEvaluation() spends from both simultaneously.
 */
function withScheduledReservation(
  local: ExpensiveEvaluationBudget,
  scheduledBudget: ScheduledInvocationBudget
): ExpensiveEvaluationBudget {
  return {
    get used() {
      return local.used;
    },
    get remaining() {
      return local.remaining;
    },
    canEvaluate: () => local.canEvaluate() && scheduledBudget.canReserve(WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST),
    recordEvaluation: () => {
      local.recordEvaluation();
      scheduledBudget.reserve(WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST);
    },
  };
}

/**
 * Whole-invocation accounting-gap follow-up: the SAME composition pattern as
 * withScheduledReservation above, applied to DetailInspectionBudget instead
 * — a detail-page fetch is only ever admitted when BOTH the local per-tick
 * CPU/fetch-count cap (DetailInspectionBudget=6, unchanged) AND the shared
 * cross-stage subrequest capacity allow it (PRODUCT_DETAIL_FETCH_RESERVATION).
 * process-watch-target.ts needs ZERO changes to its OWN chokepoint: it
 * already calls canInspect()/canInspectActionable()/recordInspection() at
 * the exact right point (before inspectCandidateProductPage()) and already
 * increments detailInspectionsDeferred when either check returns false,
 * regardless of WHICH of the two composed budgets caused the refusal.
 *
 * Scarce-capacity refinement follow-up: canInspectActionable() is the
 * STRICTER of the two checks — it additionally requires the shared budget
 * to afford WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST on top of the
 * detail-fetch cost itself, as a non-mutating `canReserve()` headroom
 * check. This never double-reserves: recordInspection() below still only
 * ever reserves PRODUCT_DETAIL_FETCH_RESERVATION (unchanged); the real
 * WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST reservation still happens
 * exactly where it already did, inside createVerifiedWebsiteDealCandidate()
 * via the SEPARATE expensiveWorkBudget. This only PREVENTS starting a
 * detail fetch that would leave no room for the expensive evaluation a
 * currently-actionable candidate could plausibly need — process-watch-
 * target.ts decides, per candidate, whether canInspect() (a KNOWN future
 * AI cooldown — see periodic-recheck.ts's own isKnownFutureCooldown()) or
 * canInspectActionable() (everything else: never-verified, retry-due,
 * VERIFIED-unblocked, or any delta/new candidate) applies.
 */
function withScheduledDetailReservation(
  local: DetailInspectionBudget,
  scheduledBudget: ScheduledInvocationBudget
): DetailInspectionBudget {
  return {
    get used() {
      return local.used;
    },
    get remaining() {
      return local.remaining;
    },
    canInspect: () => local.canInspect() && scheduledBudget.canReserve(PRODUCT_DETAIL_FETCH_RESERVATION),
    canInspectActionable: () =>
      local.canInspectActionable() &&
      scheduledBudget.canReserve(PRODUCT_DETAIL_FETCH_RESERVATION + WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST),
    recordInspection: () => {
      local.recordInspection();
      scheduledBudget.reserve(PRODUCT_DETAIL_FETCH_RESERVATION);
    },
  };
}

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
  filterUnavailable: number;
  filterNoCurrentPrice: number;
  filterNoReferenceOrPrevious: number;
  filterPriceNotLower: number;
  filterBelowThreshold: number;
  /** Of candidatesInspected, how many came from the BOUNDED PERIODIC RECHECK fallback (task item 4/6) rather than an explicit new/price/discount delta — always <= MAX_DEAL_PRODUCT_RECHECKS_PER_TICK. */
  periodicRechecks: number;
  /** CPU-limit hardening follow-up (Part 13/15) — candidates selected but never fetched because the shared per-tick DetailInspectionBudget was exhausted. Deferred, never lost. */
  detailInspectionsDeferred: number;
  /** Subrequest-exhaustion hardening follow-up — see process-watch-target.ts's ProcessWatchTargetResult for exactly what this counts; distinct from detailInspectionsDeferred (CPU/fetch-only). */
  dealEvaluationsDeferred: number;
  /** Step 1 Part 32 observability. */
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
  filterUnavailable: number;
  filterNoCurrentPrice: number;
  filterNoReferenceOrPrevious: number;
  filterPriceNotLower: number;
  filterBelowThreshold: number;
  periodicRechecks: number;
  /** CPU-limit hardening follow-up (Part 13/15) — sum of every target's detailInspectionsDeferred this tick. */
  detailInspectionsDeferred: number;
  /** True when the shared per-tick DetailInspectionBudget was exhausted at any point this tick (detailInspectionsDeferred > 0) — the tick still finished cleanly and returns "ok"; this is informational only, never a failure. CPU/fetch-only — see scheduledWorkBudgetReached for the separate subrequest-facing bound. */
  workBudgetReached: boolean;
  /** Subrequest-exhaustion hardening follow-up — sum of every target's dealEvaluationsDeferred this tick. */
  dealEvaluationsDeferred: number;
  /** True when the shared per-tick ExpensiveEvaluationBudget was exhausted at any point this tick (dealEvaluationsDeferred > 0) — informational only, never a failure. Distinct from workBudgetReached: this one is about EXTERNAL SUBREQUEST capacity (Supabase + DeepSeek calls), not CPU/detail-fetch capacity — see expensive-evaluation-budget.ts's own doc. */
  scheduledWorkBudgetReached: boolean;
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
    durationMs,
    ...(reason ? { reason } : {}),
  };
}

async function processDueTarget(
  due: DueWatchTarget,
  sampleBudget: DebugSampleBudget,
  noPriceSampleBudget: DebugSampleBudget,
  detailInspectionBudget: DetailInspectionBudget,
  verifierDecisionBudget: DebugSampleBudget,
  preCallExitBudget: DebugSampleBudget,
  expensiveWorkBudget: ExpensiveEvaluationBudget
): Promise<DealWatchTargetOutcome> {
  console.log(formatDealWatchStartLogLine(due.context.sourceSlug, due.target.normalizedUrl));

  const startedAt = Date.now();
  // Real DeepSeek DealVerifier every tick (Part 3) — degrades gracefully
  // (never crashes the scheduler) when DEEPSEEK_API_KEY is absent or the
  // call fails, exactly like the AI Retailer Scout it mirrors (Part 14).
  const verifier = createDeepSeekDealVerifier();
  const result = await processOneWatchTarget(
    due.context,
    due.target,
    verifier,
    sampleBudget,
    noPriceSampleBudget,
    detailInspectionBudget,
    verifierDecisionBudget,
    preCallExitBudget,
    expensiveWorkBudget
  );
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
      outcome.filterUnavailable = result.filterUnavailable;
      outcome.filterNoCurrentPrice = result.filterNoCurrentPrice;
      outcome.filterNoReferenceOrPrevious = result.filterNoReferenceOrPrevious;
      outcome.filterPriceNotLower = result.filterPriceNotLower;
      outcome.filterBelowThreshold = result.filterBelowThreshold;
      outcome.periodicRechecks = result.periodicRechecks;
      outcome.detailInspectionsDeferred = result.detailInspectionsDeferred;
      outcome.dealEvaluationsDeferred = result.dealEvaluationsDeferred;
      outcome.aiVerifierCalls = result.aiVerifierCalls;
      outcome.aiVerifierVerified = result.aiVerifierVerified;
      outcome.aiVerifierUncertain = result.aiVerifierUncertain;
      outcome.aiVerifierInvalid = result.aiVerifierInvalid;
      outcome.aiVerifierUnavailable = result.aiVerifierUnavailable;
      outcome.aiVerifierSkippedUnchanged = result.aiVerifierSkippedUnchanged;
      outcome.aiVerifierRetryDeferred = result.aiVerifierRetryDeferred;
      outcome.noIngestibleListing = result.noIngestibleListing;
      outcome.factualIngestionFailed = result.factualIngestionFailed;
      outcome.manualTakeover = result.manualTakeover;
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
        filterUnavailable: result.filterUnavailable,
        filterNoCurrentPrice: result.filterNoCurrentPrice,
        filterNoReferenceOrPrevious: result.filterNoReferenceOrPrevious,
        filterPriceNotLower: result.filterPriceNotLower,
        filterBelowThreshold: result.filterBelowThreshold,
        periodicRechecks: result.periodicRechecks,
        detailInspectionsDeferred: result.detailInspectionsDeferred,
        dealEvaluationsDeferred: result.dealEvaluationsDeferred,
        aiVerifierCalls: result.aiVerifierCalls,
        aiVerifierVerified: result.aiVerifierVerified,
        aiVerifierUncertain: result.aiVerifierUncertain,
        aiVerifierInvalid: result.aiVerifierInvalid,
        aiVerifierUnavailable: result.aiVerifierUnavailable,
        aiVerifierSkippedUnchanged: result.aiVerifierSkippedUnchanged,
        aiVerifierRetryDeferred: result.aiVerifierRetryDeferred,
        noIngestibleListing: result.noIngestibleListing,
        factualIngestionFailed: result.factualIngestionFailed,
        manualTakeover: result.manualTakeover,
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
    filterUnavailable: 0,
    filterNoCurrentPrice: 0,
    filterNoReferenceOrPrevious: 0,
    filterPriceNotLower: 0,
    filterBelowThreshold: 0,
    periodicRechecks: 0,
    detailInspectionsDeferred: 0,
    workBudgetReached: false,
    dealEvaluationsDeferred: 0,
    scheduledWorkBudgetReached: false,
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
    summary.filterUnavailable += result.filterUnavailable;
    summary.filterNoCurrentPrice += result.filterNoCurrentPrice;
    summary.filterNoReferenceOrPrevious += result.filterNoReferenceOrPrevious;
    summary.filterPriceNotLower += result.filterPriceNotLower;
    summary.filterBelowThreshold += result.filterBelowThreshold;
    summary.periodicRechecks += result.periodicRechecks;
    summary.detailInspectionsDeferred += result.detailInspectionsDeferred;
    summary.dealEvaluationsDeferred += result.dealEvaluationsDeferred;
    summary.aiVerifierCalls += result.aiVerifierCalls;
    summary.aiVerifierVerified += result.aiVerifierVerified;
    summary.aiVerifierUncertain += result.aiVerifierUncertain;
    summary.aiVerifierInvalid += result.aiVerifierInvalid;
    summary.aiVerifierUnavailable += result.aiVerifierUnavailable;
    summary.aiVerifierSkippedUnchanged += result.aiVerifierSkippedUnchanged;
    summary.aiVerifierRetryDeferred += result.aiVerifierRetryDeferred;
    summary.noIngestibleListing += result.noIngestibleListing;
    summary.factualIngestionFailed += result.factualIngestionFailed;
    summary.manualTakeover += result.manualTakeover;
    summary.dealCandidatesCreated += result.dealCandidatesCreated;
    summary.dealsExpired += result.dealsExpired;
  }

  summary.workBudgetReached = summary.detailInspectionsDeferred > 0;
  summary.scheduledWorkBudgetReached = summary.dealEvaluationsDeferred > 0;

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
export async function runDueDealWatchPages(
  now: Date = new Date(),
  /**
   * Whole-invocation subrequest budget (subrequest-exhaustion hardening,
   * whole-invocation follow-up) — shared with every OTHER scheduled-work
   * subsystem this SAME cron invocation runs; see cloudflare-scheduled-
   * handler.ts's own doc. Defaults to a fresh, unshared instance so every
   * OTHER existing caller/test keeps its current behavior unchanged.
   */
  scheduledBudget: ScheduledInvocationBudget = createScheduledInvocationBudget()
): Promise<RunDueDealWatchPagesResult> {
  const dueTargets = await loadDueWatchTargets(now, MAX_WATCH_PAGES_PER_TICK);
  const results: DealWatchTargetOutcome[] = [];
  const tickStartedAt = Date.now();
  // ONE sample budget shared across every due target THIS TICK (production-
  // diagnosis follow-up, Part 3) — at most MAX_FILTER_REJECTION_SAMPLES_PER_TICK
  // "[deal-filter] rejected" debug samples per invocation, never per target.
  const sampleBudget = createDebugSampleBudget();
  // Separate, own-budgeted sample for the "why did EXTRACTION itself find
  // no price" diagnostic (Part 16) — same per-tick cap, distinct question.
  const noPriceSampleBudget = createDebugSampleBudget();
  // CPU-limit hardening (Part 9/13/15): ONE detail-page-inspection budget
  // shared across every due target THIS TICK, checked before every
  // fetch+extract regardless of which target or which selection path
  // (delta vs. periodic) it came from — see detail-inspection-budget.ts's
  // own doc for why this is the primary fix for "Exceeded CPU Limit".
  // Composed with the SHARED ScheduledInvocationBudget (whole-invocation
  // accounting-gap follow-up) so a detail fetch is only ever admitted when
  // BOTH this pass's own local CPU/fetch-count cap AND the shared
  // cross-stage subrequest capacity allow it.
  const detailInspectionBudget = withScheduledDetailReservation(createDetailInspectionBudget(), scheduledBudget);
  // Bounded "[deal-verifier] decision" sample budget (observability
  // follow-up Part 2) — shared across every due target THIS TICK, same
  // posture as sampleBudget/noPriceSampleBudget above: at most a few real
  // verifier decisions logged per tick, never one per candidate.
  const verifierDecisionBudget = createDebugSampleBudget();
  // Bounded "[deal-verifier] pre-call-exit" sample budget (production-
  // diagnosis follow-up — post-filter visibility gap) — shared across every
  // due target THIS TICK, same posture as the other budgets above.
  const preCallExitBudget = createDebugSampleBudget();
  // Subrequest-exhaustion hardening follow-up: ONE expensive-evaluation
  // budget shared across every due target THIS TICK, checked right before
  // any real DealVerifier (DeepSeek) call — a SEPARATE bound from
  // detailInspectionBudget above (that one is CPU/fetch-only; this one
  // covers the external-subrequest-heavy persist+AI+save+deal-write chain
  // that follows a fetch). See expensive-evaluation-budget.ts's own doc for
  // why this exists and how MAX_EXPENSIVE_DEAL_EVALUATIONS_PER_TICK was
  // sized. Composed with the SHARED, whole-invocation ScheduledInvocationBudget
  // (subrequest-exhaustion hardening, whole-invocation follow-up) so an
  // evaluation is only ever admitted when BOTH this pass's own local count
  // cap AND the shared cross-stage subrequest capacity allow it.
  const expensiveWorkBudget = withScheduledReservation(createExpensiveEvaluationBudget(), scheduledBudget);

  for (const due of dueTargets) {
    // Whole-invocation accounting-gap follow-up: checkDealWatchPage()'s own
    // hub-page fetch + its normal per-target Supabase bookkeeping happens
    // regardless of whether this check turns out unchanged/baseline/changed/
    // not_watchable/error — so this reservation is made BEFORE that work
    // ever starts, for every attempted target, not conditionally per
    // outcome. A refusal here simply stops the loop for this tick (same
    // "break", never "continue" — a partially-checked remainder would be
    // meaningless) — every remaining due target stays exactly as due as it
    // was, picked up again next tick; never marked failed/error because of
    // it (see scheduled-invocation-budget.ts's own WATCH_PAGE_CHECK_RESERVATION
    // doc for the exact cost breakdown).
    //
    // Useless-second-hub follow-up: the admission check below is
    // NON-MUTATING and requires headroom for the hub check itself PLUS one
    // full product-detail-and-evaluation path
    // (WATCH_PAGE_CHECK_RESERVATION + PRODUCT_DETAIL_FETCH_RESERVATION +
    // WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST = 9 + 4 + 15 = 28) — never
    // just the 9-unit hub-check cost alone. Starting a new hub's watch-page
    // check when fewer than 28 units remain would let this pass spend 9
    // units confirming a hub changed, only to immediately defer every one of
    // its own product details afterward (no headroom left to fetch or
    // evaluate even one), which both wastes that hub's own budget AND can
    // starve later scheduler stages (website-deal verification, DealJudge)
    // that still need their own reservation out of the SAME shared budget
    // this same invocation. The actual per-stage reservations below are
    // UNCHANGED (still 9 here, still 4/15 inside processDueTarget's own
    // detail/expensive-evaluation budgets) — this is an ADMISSION check only,
    // never an upfront 28-unit reservation.
    if (
      results.length >= MAX_WATCH_PAGES_PER_TICK ||
      Date.now() - tickStartedAt >= WATCHER_WORK_BUDGET_MS ||
      !scheduledBudget.canReserve(WATCH_PAGE_CHECK_RESERVATION + PRODUCT_DETAIL_FETCH_RESERVATION + WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST)
    ) {
      break;
    }

    scheduledBudget.reserve(WATCH_PAGE_CHECK_RESERVATION);

    try {
      results.push(
        await processDueTarget(
          due,
          sampleBudget,
          noPriceSampleBudget,
          detailInspectionBudget,
          verifierDecisionBudget,
          preCallExitBudget,
          expensiveWorkBudget
        )
      );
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
