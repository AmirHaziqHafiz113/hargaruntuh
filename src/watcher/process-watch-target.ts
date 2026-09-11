/**
 * processOneWatchTarget — the per-TARGET (one watch page) unit of work:
 *
 *   checkDealWatchPage() -> (when "changed") inspect each new/price-
 *   changed/discount-changed product link -> (when "changed" or
 *   "unchanged") optionally recheck a small rotating subset of this hub's
 *   own already-known products -> passesCheapDealFilter() ->
 *   createVerifiedWebsiteDealCandidate() (factual persistence via
 *   src/ingestion/observe-listing.ts -> DealVerifier -> existing deal
 *   repository, Step 1 Part 6/7/8; ingestion-orchestration boundary
 *   follow-up)
 *
 * Extracted out of run-deal-watch-check.ts (the per-SOURCE orchestrator,
 * which loops this over every watch page for one retailer) so the
 * scheduler's own cross-source, due-order pass
 * (src/operations/scheduler/run-due-deal-watch-pages.ts) can drive
 * individual due targets directly, in due order, across DIFFERENT
 * retailers within one shared per-tick budget — see that module's own doc
 * for why per-source looping alone would not respect a global due-order.
 *
 * `"baseline"` and `"not_watchable"` checkDealWatchPage() results do NO
 * further work here at all (task item 5: a baseline must never look like a
 * wave of new deals; a not-watchable page is never inspected). `"changed"`
 * additionally inspects its explicit deltas (task item 7A/7B/7C), never a
 * full re-scan of every product on the page. PERIODIC RECHECK (task:
 * "discount-delta triggering for price-hidden deal hubs", item 4) is the
 * one exception to "only changed pages get inspected": it runs on BOTH
 * `"changed"` and `"unchanged"` checks, because its entire purpose is
 * catching a silent absolute-price change that a price-hidden deal hub
 * (Senheng's real cards: currentPrice/referencePrice/discountPercent can
 * all stay byte-identical while the underlying price moves) can leave the
 * v3 fingerprint completely unable to detect on its own.
 *
 * -----------------------------------------------------------------------------
 * Step 1 — DealJudge replaced by DealVerifier at THIS stage
 * -----------------------------------------------------------------------------
 * Prior versions called a (no-op) DealJudge here and unconditionally
 * batched every non-IGNORE candidate's listing into ONE handoff call at
 * the end of processOneWatchTarget. Step 1 moves DealJudge to a LATER,
 * independent-second-verification stage (src/deals/verify-website-
 * candidate.ts, at least 60s after candidate creation — Part 9) and
 * inserts a REAL DealVerifier gate HERE instead, at first detection (Part
 * 6/7/8): "does this evidence genuinely represent a deal, or is it
 * misleading?" — a materially different question than "is it worth
 * publishing?". Each qualifying candidate now calls
 * createVerifiedWebsiteDealCandidate() (src/deals/website-candidate.ts)
 * individually — that function owns its OWN handoff call (and, only when
 * VERIFIED, the resulting candidate `deals` row) rather than this module
 * batching listings for one handoff at the end; a candidate whose
 * evidence isn't verified is simply never handed off at all (Part 6:
 * "ZERO AI [writes]... keep product/listing internally if already
 * observed").
 */

import "server-only";

import { createVerifiedWebsiteDealCandidate, expireNonQualifyingWebsiteDeal } from "@/deals/website-candidate";
import type { DealVerifier } from "@/ai/deal-verifier/types";

import { checkDealWatchPage } from "./check-deal-watch-page";
import { MAX_DEAL_PRODUCT_RECHECKS_PER_TICK, MAX_NEW_PRODUCTS_PER_WATCH_CHECK } from "./config";
import { createDebugSampleBudget, type DebugSampleBudget } from "./debug-sample-budget";
import { createDetailInspectionBudget, type DetailInspectionBudget } from "./detail-inspection-budget";
import { passesCheapDealFilter, type DealFilterRejectionReason } from "./deal-filter";
import { createExpensiveEvaluationBudget, type ExpensiveEvaluationBudget } from "./expensive-evaluation-budget";
import { inspectCandidateProductPage } from "./inspect-candidate";
import { loadKnownListingPrices } from "./known-listing-prices";
import { loadDealHubProductRecheckCandidates, markProductPageObserved } from "./periodic-recheck-repository";
import { selectPeriodicRecheckCandidates } from "./periodic-recheck";
import type { DealWatchRetailerContext, WatchPageCheckResult, WatchProductCandidate, WatchTarget } from "./types";

export interface ProcessWatchTargetResult {
  checkResult: WatchPageCheckResult;
  candidatesInspected: number;
  candidatesFilteredOut: number;
  /**
   * Rejection-reason breakdown of candidatesFilteredOut (production-
   * diagnosis follow-up) — see deal-filter.ts's DealFilterRejectionReason
   * for exactly what each counts. Always sums to candidatesFilteredOut.
   */
  filterUnavailable: number;
  filterNoCurrentPrice: number;
  filterNoReferenceOrPrevious: number;
  filterPriceNotLower: number;
  filterBelowThreshold: number;
  /** Of candidatesInspected, how many were selected via the BOUNDED PERIODIC RECHECK fallback (task item 4/6) rather than an explicit new/price/discount delta — always <= MAX_DEAL_PRODUCT_RECHECKS_PER_TICK. */
  periodicRechecks: number;
  /**
   * Candidate URLs that were selected (delta or periodic) but never
   * actually fetched/extracted because the shared per-tick
   * DetailInspectionBudget was already exhausted (CPU-limit hardening
   * follow-up, Part 13/15) — deferred, never lost: eligible again on this
   * hub's next due check or periodic rotation.
   */
  detailInspectionsDeferred: number;
  /**
   * Subrequest-exhaustion hardening follow-up — a candidate that WAS
   * eligible for a real AI call (facts persisted, fingerprint/cooldown
   * check passed) but the shared per-tick ExpensiveEvaluationBudget was
   * already exhausted (`status: "deferred"`) — DealVerifier was never
   * called. Deferred, never lost: eligible again on this hub's next due
   * check. Distinct from detailInspectionsDeferred (CPU/fetch-only) and
   * from aiVerifierRetryDeferred (a cooldown, not a local capacity limit).
   */
  dealEvaluationsDeferred: number;
  /** Step 1 Part 32 observability — DealVerifier calls and their outcomes. */
  aiVerifierCalls: number;
  aiVerifierVerified: number;
  aiVerifierUncertain: number;
  aiVerifierInvalid: number;
  aiVerifierUnavailable: number;
  /** Verifier-hardening follow-up 2 — same fingerprint as the persisted `listings.ai_verification` state, already VERIFIED: zero AI calls, zero deal-row writes. See src/deals/ai-verification-state.ts's own eligibility doc. */
  aiVerifierSkippedUnchanged: number;
  /** Verifier-hardening follow-up 2 — same fingerprint, a non-VERIFIED verdict's retry cooldown has not yet elapsed. Distinct from aiVerifierSkippedUnchanged: this one WILL eventually re-reach AI (once nextEligibleAt passes, or the fingerprint changes), that one never will until the facts themselves change. */
  aiVerifierRetryDeferred: number;
  /**
   * Production-diagnosis follow-up (post-filter visibility gap) — every
   * OTHER real early-return createVerifiedWebsiteDealCandidate() can report
   * for a filter-PASSING candidate, so a silent gap here is never invisible
   * again the way it was before this counter existed. See src/deals/
   * website-candidate.ts's CreateVerifiedWebsiteDealCandidateResult for the
   * exact taxonomy these mirror.
   */
  /** A filter-passing candidate whose extraction/normalization/validation never produced an ingestible NormalizedListing at all (`status: "no_listing"`). */
  noIngestibleListing: number;
  /** persistNormalizedListingObservation() rejected the observation — validation/marketplace-resolution/persist failure (`status: "ingestion_failed"`; see src/ingestion/observe-listing.ts's own error taxonomy). */
  factualIngestionFailed: number;
  /** VERIFIED, but the existing deal for this listing is manually managed — a real AI call happened (counted in aiVerifierCalls/aiVerifierVerified too) but the verdict was discarded, never overwriting manual ownership (`status: "manual_takeover"`). */
  manualTakeover: number;
  /** Website deal candidates created/refreshed this pass (Part 32: dealCandidatesCreated). */
  dealCandidatesCreated: number;
  /** Part 21/23/32: existing candidate/active deals expired this pass because a fresh detail-page observation no longer supports them (e.g. price recovered) — purely deterministic, never from a fetch failure. */
  dealsExpired: number;
}

function emptyResult(checkResult: WatchPageCheckResult): ProcessWatchTargetResult {
  return {
    checkResult,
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

/**
 * Bounded, SAFE debug sample for one rejected candidate — bounded product
 * facts only, never raw HTML/cookies/headers/credentials. Gated on the
 * shared per-invocation DebugSampleBudget (at most
 * MAX_FILTER_REJECTION_SAMPLES_PER_TICK per tick, across every target) so a
 * noisy tick can never spam the log.
 */
function logFilterRejectionSample(candidate: WatchProductCandidate, filter: { discountPercent: number | null; savingsAmount: number | null; reason: DealFilterRejectionReason | null; facts: { currentPrice: number | null; referencePrice: number | null; previousObservedPrice: number | null } }): void {
  console.debug("[deal-filter] rejected", {
    title: candidate.title,
    url: candidate.productUrl,
    currentPrice: filter.facts.currentPrice,
    referencePrice: filter.facts.referencePrice,
    previousObservedPrice: filter.facts.previousObservedPrice,
    savings: filter.savingsAmount,
    discountPercent: filter.discountPercent,
    availability: candidate.availability,
    reason: filter.reason,
  });
}

/**
 * Bounded, SAFE debug sample for a candidate whose currentPrice ended up
 * null — reports which extraction SIGNALS were present, WITHOUT raw HTML
 * (production-diagnosis follow-up Part 16). Gated on its OWN
 * MAX_FILTER_REJECTION_SAMPLES_PER_TICK-sized budget, separate from the
 * filter-rejection sample above (a different diagnostic question: "why did
 * the FILTER reject this" vs. "why did EXTRACTION itself find no price").
 */
function logNoCurrentPriceSample(candidate: WatchProductCandidate): void {
  console.debug("[price-extraction] no-current-price", {
    url: candidate.productUrl,
    title: candidate.title,
    jsonLdProductFound: candidate.priceSignals?.jsonLdProductFound ?? false,
    jsonLdOfferFound: candidate.priceSignals?.jsonLdOfferFound ?? false,
    offerPriceFound: candidate.priceSignals?.offerPriceFound ?? false,
    metaPriceFound: candidate.priceSignals?.metaPriceFound ?? false,
    platformPriceFound: candidate.priceSignals?.platformPriceFound ?? false,
    htmlPriceBlockFound: candidate.priceSignals?.htmlPriceBlockFound ?? false,
  });
}

function tallyFilterRejection(result: ProcessWatchTargetResult, reason: DealFilterRejectionReason | null): void {
  switch (reason) {
    case "UNAVAILABLE":
      result.filterUnavailable += 1;
      break;
    case "NO_CURRENT_PRICE":
      result.filterNoCurrentPrice += 1;
      break;
    case "NO_REFERENCE_OR_PREVIOUS_PRICE":
      result.filterNoReferenceOrPrevious += 1;
      break;
    case "CURRENT_NOT_BELOW_REFERENCE":
      result.filterPriceNotLower += 1;
      break;
    case "BELOW_THRESHOLD":
      result.filterBelowThreshold += 1;
      break;
    case null:
      // Unreachable in practice — this is only ever called when
      // filter.passes is false, which always sets a reason. No counter to
      // bump for a defensive null.
      break;
  }
}

/**
 * Fetch + deterministic filter + AI-verify + (maybe) create a candidate for
 * ONE candidate URL — the exact same pipeline for a delta-triggered URL and
 * a periodic-recheck URL; the only thing that differs between them is HOW
 * the URL was selected, never what happens to it once selected.
 * `retailerDisplayedDiscountPercent` is not currently threaded through from
 * the card-local badge WatchPageCheckResult only returns URL lists, not
 * per-URL signal data) — passed as null, a documented, safe simplification
 * (optional context for the AI, never required for correctness).
 *
 * CPU-limit hardening (production-diagnosis follow-up Part 13/15): the
 * shared `detailInspectionBudget` is checked FIRST, before the actual
 * fetch+extract — the expensive part of this whole function. Once
 * exhausted, this URL (and every one after it, across every remaining
 * target this tick) is simply deferred, never fetched at all — no
 * exception, no partial work lost, just counted so the caller can log
 * `detailInspectionsDeferred`/`workBudgetReached` and let a LATER tick pick
 * it back up through its own normal delta/periodic-rotation selection.
 *
 * Production-diagnosis follow-up (detail-admission headroom): EVERY
 * candidate — periodic or delta, regardless of its own PRE-FETCH AI-
 * scheduling classification — uses the SAME strict canInspectActionable()
 * check (detail-fetch + expensive-evaluation headroom together). A prior
 * version of this check used the looser, detail-only canInspect() for a
 * candidate already known (from its persisted ai_verification, pre-fetch)
 * to be inside an active AI retry cooldown — but a pre-fetch cooldown state
 * cannot predict whether the FRESH facts this exact fetch reveals will
 * change the evidence fingerprint, which immediately bypasses that SAME
 * cooldown (evaluateAiVerifierEligibility's own `fingerprint_changed`
 * branch) — production showed exactly this: two products classified
 * future-cooldown pre-fetch turned out to have genuinely changed evidence
 * post-fetch, reached AI eligibility, and then had no expensive-evaluation
 * headroom left because none had been preserved for them. Every detail
 * fetch that could possibly lead to a DealVerifier call — which is to say
 * every one, since the fingerprint is only knowable after fetching — must
 * preserve that headroom up front.
 */
/**
 * Product-detail CPU-runaway follow-up (task item 2) — bounded, production-
 * safe per-phase timing for ONE product-detail inspection, so a future CPU
 * incident can be localized from logs alone without needing to reproduce it
 * live. Never HTML, prompts, secrets, or full AI payloads — bounded numeric
 * fields and the URL only. `fetchMs`/`extractMs` come from
 * inspectCandidateProductPage's own optional timing hook (fetch+body-read
 * combined, since safeFetchText performs both as one inseparable await —
 * same posture as the watch-page phase-timing's own fetchMs). `persistMs`
 * intentionally covers the WHOLE createVerifiedWebsiteDealCandidate() call
 * (factual persistence, AI-eligibility check, verifier prompt
 * serialization, the real DealVerifier network call, and any resulting
 * candidate/active deal write) as one combined span — that function has its
 * own extensive, independently maintained test suite; splitting its
 * internals into separately timed sub-phases was judged not worth the added
 * coupling/risk, especially since none of those sub-steps do the kind of
 * whole-document regex work this follow-up's own audit found to be the
 * actual CPU risk (see extract.ts's own MAX_SCRIPT_BLOCK_CHARS doc) —
 * `verifierPrepMs`/`verifierCallMs`/`candidateWriteMs` are therefore logged
 * as "-" (folded into persistMs) rather than fabricating false precision.
 * `bodyReadMs` is likewise always "-" (folded into fetchMs) for the same
 * reason. Fields never reached because of an earlier return are "-".
 */
interface ProductDetailPhaseTimings {
  fetchMs?: number;
  extractMs?: number;
  filterMs?: number;
  persistMs?: number;
}

/**
 * Periodic-recheck-selection-proof follow-up (task item 5): `selection`
 * distinguishes a delta-triggered URL (task 7A/7B/7C — new/price-changed/
 * discount-changed on the hub page RIGHT NOW) from a periodic-recheck URL
 * (this hub's own rotating subset, selectPeriodicRecheckCandidates) — proven
 * directly in the log, from the SAME call site that actually selected this
 * URL, never inferred from `discovered_pages`/`listings` state afterward.
 */
function logProductDetailPhaseTimings(
  url: string,
  selection: "delta" | "periodic",
  outcome: string,
  timings: ProductDetailPhaseTimings,
  totalMs: number
): void {
  console.log(
    `[product-detail-phase] url=${url} selection=${selection} outcome=${outcome} fetchMs=${timings.fetchMs ?? "-"} bodyReadMs=- extractMs=${timings.extractMs ?? "-"} persistMs=${timings.persistMs ?? "-"} filterMs=${timings.filterMs ?? "-"} verifierPrepMs=- verifierCallMs=- candidateWriteMs=- totalMs=${totalMs}`
  );
}

/**
 * Exported for Tier 3 reuse (generic Website Retailer discovery, Part A) —
 * src/operations/scheduler/run-due-product-fallback-targets.ts calls this
 * SAME function directly, for a rotating individual `page_type='product'`
 * page that has no hub to diff, instead of duplicating the fetch -> filter
 * -> verify -> create chain. `selection` stays `"delta"` for a Tier 3 call
 * (there is no periodic-recheck concept for a page that already IS the one
 * thing being checked) — see that module's own doc for the full rationale.
 */
export async function inspectFilterVerifyAndCreate(
  url: string,
  selection: "delta" | "periodic",
  context: DealWatchRetailerContext,
  watchUrl: string,
  verifier: DealVerifier,
  previousObservedPrice: number | null,
  result: ProcessWatchTargetResult,
  sampleBudget: DebugSampleBudget,
  noPriceSampleBudget: DebugSampleBudget,
  detailInspectionBudget: DetailInspectionBudget,
  verifierDecisionBudget: DebugSampleBudget,
  preCallExitBudget: DebugSampleBudget,
  expensiveWorkBudget: ExpensiveEvaluationBudget
): Promise<void> {
  const startedAt = Date.now();
  const timings: ProductDetailPhaseTimings = {};

  function finish(outcome: string): void {
    logProductDetailPhaseTimings(url, selection, outcome, timings, Date.now() - startedAt);
  }

  if (!detailInspectionBudget.canInspectActionable()) {
    result.detailInspectionsDeferred += 1;
    finish("deferred_budget");

    return;
  }

  detailInspectionBudget.recordInspection();

  const candidate = await inspectCandidateProductPage(url, context, watchUrl, (fetchTimings) => {
    timings.fetchMs = fetchTimings.fetchMs;
    timings.extractMs = fetchTimings.extractMs;
  });

  if (!candidate) {
    finish("no_candidate");

    return;
  }

  // Periodic-rotation follow-up (periodic-recheck-repository.ts's own
  // top-of-file doc): a successful fetch IS an observation of THIS product
  // page regardless of what AI/deal-write outcome follows below
  // (retry_deferred/skipped_unchanged included) — stamped by the ORIGINAL
  // `url` (the discovered/normalized URL this candidate was selected by),
  // never `candidate.productUrl` (which can diverge via the page's own
  // canonical URL tag).
  await markProductPageObserved(context.dataSourceId, url);

  result.candidatesInspected += 1;

  const filterStartedAt = Date.now();
  const filter = passesCheapDealFilter({
    currentPrice: candidate.currentPrice,
    referencePrice: candidate.referencePrice,
    previousObservedPrice,
    availability: candidate.availability,
  });

  timings.filterMs = Date.now() - filterStartedAt;

  if (!filter.passes) {
    result.candidatesFilteredOut += 1;
    tallyFilterRejection(result, filter.reason);

    if (sampleBudget.canSample()) {
      logFilterRejectionSample(candidate, filter);
      sampleBudget.recordSample();
    }

    // Separate, own-budgeted diagnostic (Part 16) — only meaningful when
    // extraction itself found no current price at all, distinct from the
    // filter-rejection sample above (which covers every rejection reason,
    // including UNAVAILABLE/threshold cases that DID have a price).
    if (candidate.currentPrice === null && noPriceSampleBudget.canSample()) {
      logNoCurrentPriceSample(candidate);
      noPriceSampleBudget.recordSample();
    }

    // Part 21/23: this is a GENUINE fresh detail-page observation (never a
    // fetch failure — inspectCandidateProductPage already returned a
    // non-null candidate above) that no longer supports a deal. Purely
    // deterministic, no AI: expires WHATEVER automated candidate/active
    // deal currently exists for this exact product, a no-op for the
    // overwhelming majority of filtered-out products that were never a
    // deal at all.
    const expiry = await expireNonQualifyingWebsiteDeal(candidate.productUrl);

    if (expiry === "expired") {
      result.dealsExpired += 1;
    }

    finish("filtered_out");

    return;
  }

  // Production-diagnosis follow-up: this module used to short-circuit here
  // with `if (!candidate.listing) return;` — a SILENT drop with no counter
  // and no log, indistinguishable in the tick summary from "nothing to do".
  // createVerifiedWebsiteDealCandidate() already has the identical guard
  // internally (returning `status: "no_listing"`), so removing the
  // duplicate here does not change WHAT happens to a listing-less
  // candidate — it only means the outcome is now real, tallied, observable
  // data instead of disappearing before it could ever be counted.
  //
  // Verifier-hardening follow-up 2: this module no longer decides AI
  // eligibility itself — createVerifiedWebsiteDealCandidate() does, against
  // the persisted listings.ai_verification state (the source of truth for
  // "has this exact evidence already been verified", never the scalar
  // current_price/original_price/stock_status columns — see
  // src/deals/ai-verification-state.ts's own doc). EVERY filter-passing
  // candidate reaches it now; the returned status says whether a real AI
  // call happened, was skipped, was deferred, or never got that far at all.
  const persistStartedAt = Date.now();
  const outcome = await createVerifiedWebsiteDealCandidate({
    candidate,
    context,
    provenanceWatchUrl: watchUrl,
    discountPercent: filter.discountPercent as number,
    savingsAmount: filter.savingsAmount as number,
    evidenceType: filter.evidenceType!,
    previousObservedPrice,
    retailerDisplayedDiscountPercent: null,
    verifier,
    verifierDecisionBudget,
    preCallExitBudget,
    expensiveWorkBudget,
  });

  timings.persistMs = Date.now() - persistStartedAt;
  finish(outcome.status);

  switch (outcome.status) {
    case "candidate_upserted":
      result.aiVerifierCalls += 1;
      result.dealCandidatesCreated += 1;
      result.aiVerifierVerified += 1;
      break;
    case "active_refreshed":
      // Part 21: a still-qualifying re-observation of an ALREADY active
      // deal — genuinely VERIFIED, just never counted as a newly CREATED
      // candidate (nothing new was created; the existing active deal's
      // facts were refreshed in place).
      result.aiVerifierCalls += 1;
      result.aiVerifierVerified += 1;
      break;
    case "not_verified":
      result.aiVerifierCalls += 1;

      if (outcome.verdict === "INVALID") {
        result.aiVerifierInvalid += 1;
      } else {
        // Below-threshold VERIFIED counts as UNCERTAIN for observability —
        // it never created a candidate either way.
        result.aiVerifierUncertain += 1;
      }
      break;
    case "ai_unavailable":
      result.aiVerifierCalls += 1;
      result.aiVerifierUnavailable += 1;
      break;
    case "skipped_unchanged":
      // Same fingerprint, already VERIFIED — zero AI calls, not counted in
      // aiVerifierCalls at all (no call was attempted).
      result.aiVerifierSkippedUnchanged += 1;
      break;
    case "retry_deferred":
      // Same fingerprint, a non-VERIFIED verdict's cooldown has not yet
      // elapsed — zero AI calls this tick, but (unlike skipped_unchanged)
      // this listing WILL become eligible again once nextEligibleAt passes.
      result.aiVerifierRetryDeferred += 1;
      break;
    case "manual_takeover":
      // A real verify() call DID happen (VERIFIED, sufficient confidence) —
      // it is the deal-row write that was refused, not the AI call, so this
      // still counts toward aiVerifierCalls/aiVerifierVerified same as
      // candidate_upserted/active_refreshed, plus its own reason counter.
      result.aiVerifierCalls += 1;
      result.aiVerifierVerified += 1;
      result.manualTakeover += 1;
      break;
    case "no_listing":
      result.noIngestibleListing += 1;
      break;
    case "ingestion_failed":
      result.factualIngestionFailed += 1;
      break;
    case "deferred":
      result.dealEvaluationsDeferred += 1;
      break;
  }
}

export async function processOneWatchTarget(
  context: DealWatchRetailerContext,
  target: WatchTarget,
  verifier: DealVerifier,
  /**
   * Shared across an entire watcher invocation (one runDueDealWatchPages()
   * tick, several targets) when the caller passes them explicitly — see
   * that module's own use. Each defaults to a fresh per-call instance so
   * every OTHER existing caller (runDealWatchCheck's per-source loop,
   * tests) keeps its current behavior unchanged.
   */
  sampleBudget: DebugSampleBudget = createDebugSampleBudget(),
  noPriceSampleBudget: DebugSampleBudget = createDebugSampleBudget(),
  detailInspectionBudget: DetailInspectionBudget = createDetailInspectionBudget(),
  /** Bounded "[deal-verifier] decision" sample budget (observability follow-up Part 2) — same "shared across a tick, defaults to a fresh per-call instance" posture as the other budgets above. */
  verifierDecisionBudget: DebugSampleBudget = createDebugSampleBudget(),
  /** Bounded "[deal-verifier] pre-call-exit" sample budget (production-diagnosis follow-up) — same posture as the other budgets above. */
  preCallExitBudget: DebugSampleBudget = createDebugSampleBudget(),
  /** Subrequest-exhaustion hardening follow-up — same "shared across a tick, defaults to a fresh per-call instance" posture as the other budgets above; see expensive-evaluation-budget.ts's own doc for why this is a SEPARATE bound from detailInspectionBudget. */
  expensiveWorkBudget: ExpensiveEvaluationBudget = createExpensiveEvaluationBudget()
): Promise<ProcessWatchTargetResult> {
  const checkResult = await checkDealWatchPage(context, target);
  const result = emptyResult(checkResult);

  if (checkResult.status !== "changed" && checkResult.status !== "unchanged") {
    return result;
  }

  const deltaUrls = new Set<string>();
  let boundedDeltaUrls: string[] = [];

  if (checkResult.status === "changed") {
    // Task item 7A/7B/7C: inspect a URL only when it's new, its deal-page
    // price differs from Cheapskit's own stored listing price, or its
    // card-local discountPercent differs from the last observed value —
    // never every product on a changed page. New URLs take priority, then
    // price-changed, then discount-changed, when the combined set exceeds
    // the per-check bound.
    boundedDeltaUrls = [...checkResult.newUrls, ...checkResult.priceChangedUrls, ...checkResult.discountChangedUrls]
      .filter((url, index, all) => all.indexOf(url) === index)
      .slice(0, MAX_NEW_PRODUCTS_PER_WATCH_CHECK);
  }

  // Bounded periodic recheck (task item 4) — runs on "changed" AND
  // "unchanged" (see this module's own doc for why), never on "baseline"
  // (a brand-new watch target's own first-ever lineup is not yet due for
  // anything). Eligibility comes ENTIRELY from
  // loadDealHubProductRecheckCandidates's own query (discovered_from =
  // THIS watch page) — never every product on the page, never the old
  // catalogue crawler.
  const recheckCandidates = await loadDealHubProductRecheckCandidates(context.dataSourceId, checkResult.watchUrl);
  const eligibleForRecheck = recheckCandidates.filter((candidate) => !boundedDeltaUrls.includes(candidate.url));
  const now = new Date();
  const periodicUrls = selectPeriodicRecheckCandidates(eligibleForRecheck, MAX_DEAL_PRODUCT_RECHECKS_PER_TICK, now);

  // ONE batched read for Cheapskit's own previously observed price (Part 6
  // Path A) across every URL this tick will inspect — never per-URL, and
  // read BEFORE any handoff/ingestion this tick could perform, so it never
  // reflects a write this SAME tick just made. AI-verifier eligibility is a
  // SEPARATE concern now (Verifier-hardening follow-up 2) — see
  // createVerifiedWebsiteDealCandidate()'s own doc.
  const allUrls = [...boundedDeltaUrls, ...periodicUrls.map((candidate) => candidate.url)];
  const previousPrices = await loadKnownListingPrices(allUrls);

  // Priority order within this target (task's own "changed/new before
  // periodic cold-start" requirement): delta URLs (task 7A/7B/7C — new,
  // price-changed, discount-changed on the hub page RIGHT NOW) are always
  // attempted before periodic rechecks. WITHIN the periodic pool itself,
  // selectPeriodicRecheckCandidates() now ranks by a combined truth-refresh
  // + AI-scheduling priority (scarce-capacity refinement follow-up: see its
  // own doc) — a full cross-target/cross-tier reorder (e.g. an active-deal
  // periodic recheck on target #2 jumping ahead of an ordinary delta URL on
  // target #1) would need restructuring how due targets are walked
  // entirely and is out of scope here; the GLOBAL detailInspectionBudget
  // below is what actually bounds worst-case CPU regardless of this local
  // ordering.
  for (const url of boundedDeltaUrls) {
    deltaUrls.add(url);
    await inspectFilterVerifyAndCreate(
      url,
      "delta",
      context,
      checkResult.watchUrl,
      verifier,
      previousPrices.get(url) ?? null,
      result,
      sampleBudget,
      noPriceSampleBudget,
      detailInspectionBudget,
      verifierDecisionBudget,
      preCallExitBudget,
      expensiveWorkBudget
    );
  }

  for (const candidate of periodicUrls) {
    result.periodicRechecks += 1;
    await inspectFilterVerifyAndCreate(
      candidate.url,
      "periodic",
      context,
      checkResult.watchUrl,
      verifier,
      previousPrices.get(candidate.url) ?? null,
      result,
      sampleBudget,
      noPriceSampleBudget,
      detailInspectionBudget,
      verifierDecisionBudget,
      preCallExitBudget,
      expensiveWorkBudget
    );
  }

  return result;
}
