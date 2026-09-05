/**
 * createVerifiedWebsiteDealCandidate — Step 1's cold-start-closing,
 * AI-gated website deal candidate creation (Part 6/7/8). This is THE one
 * place a web-crawl-sourced `deals` row is ever created or refreshed —
 * source-policy.ts now excludes web-crawl listings from evaluateDeals()
 * entirely (see that file's own Step 1 doc) specifically so this is the
 * ONLY path, never a second competing one.
 *
 * Called from the watcher (src/watcher/process-watch-target.ts) in place
 * of the old no-op DealJudge call, for EVERY candidate that already cleared
 * the deterministic passesCheapDealFilter gate (Part 6) — process-watch-
 * target.ts no longer pre-filters which candidates reach this function at
 * all; the AI-eligibility decision now lives entirely HERE, against the
 * persisted `listings.ai_verification` state (Verifier-hardening follow-up
 * 2). Flow ("CODE HANDLES FACTS, AI HANDLES MEANING"):
 *
 *   persistNormalizedListingObservation() (src/ingestion/observe-listing.ts
 *     — the SAME validate/resolve/persist primitives runIngestion() itself
 *     uses, reused verbatim, but WITHOUT an `import_runs` row) FIRST,
 *     unconditionally, for every candidate that reaches here with a
 *     price-observable listing (Part 7: factual ingestion is never gated on
 *     AI, and keeps building price_history even when the verdict below ends
 *     up UNCERTAIN/INVALID/unavailable) — production-diagnosis follow-up
 *     (ingestion-orchestration boundary): the watcher observes one product
 *     per call, continuously, every minute; creating a whole source-level
 *     `import_runs` row per product collided with
 *     `import_runs_one_inflight_per_source` (0007_import_overlap_guard.sql)
 *     the moment more than one call for the same retailer overlapped or a
 *     prior run was ever left stuck — a batch/feed-import concern this
 *     continuous per-product path never needed in the first place. On
 *     success this returns the listing id DIRECTLY, so no separate
 *     product-URL lookup is needed or possible to fail ->
 *   loadListingAiVerificationById() — reads the SAME listing's PRIOR
 *     ai_verification state BY THAT ID (never re-derived from
 *     current_price/original_price/stock_status — those are factual
 *     columns, a completely separate concern from what AI already decided;
 *     see ai-verification-state.ts's own doc) -> compute this observation's
 *     computeDealEvidenceFingerprint() -> evaluateAiVerifierEligibility():
 *       not eligible (same fingerprint, still VERIFIED)          -> "skipped_unchanged", zero further work
 *       not eligible (same fingerprint, still inside a cooldown) -> "retry_deferred", zero further work
 *       eligible (no prior state / fingerprint changed / cooldown elapsed) -> proceed to DealVerifier.verify() ->
 *   ANY verdict (including a transport failure) -> saveListingAiVerification()
 *     persists {fingerprint, verdict, confidence, reason, verifiedAt,
 *     nextEligibleAt, provider, model} — VERIFIED gets nextEligibleAt=null
 *     (skipped forever until the fingerprint itself changes); UNCERTAIN/
 *     INVALID/AI_UNAVAILABLE each get their own cooldown (config.ts) ->
 *   not VERIFIED (or confidence below threshold, persisted as UNCERTAIN for
 *     retry purposes) -> stop, NO deal-row writes (Part 6/14: "do not
 *     create/activate a deal from AI uncertainty") — the factual
 *     product/listing/price_history observation from the ingestion step
 *     above is KEPT, it is simply never turned into a candidate/active deal ->
 *   VERIFIED -> findExistingDeal() -> one of:
 *       existing deal is ALREADY "active" (Part 21: continuous
 *         revalidation) -> refreshDealFacts() syncs price/discount/savings
 *         ONLY (never resets the Judge's own score, never downgrades status
 *         back to "candidate") -> patchDealReason() layers fresh aiVerifier
 *         evidence on top
 *       otherwise -> upsertQualifyingDeal() (EXISTING, reused verbatim)
 *         with status ALWAYS "candidate" (Part 8: "NOT active", regardless
 *         of score) -> patchDealReason() layers the AI-specific evidence
 *         (evidenceType/eventType/aiVerifier) onto the SAME reason jsonb
 *         the deal engine already writes, no new column/table (Part 16/39)
 *
 * Never lets AI write anything itself (Part 2): every actual database
 * write here is an EXISTING, deterministic repository function; the AI
 * verdict only ever decides WHETHER the deal-row functions (upsert/refresh)
 * get called — factual ingestion no longer waits on it at all.
 */

import "server-only";

import { getAiDealVerifierMinConfidence, getAiVerifierInvalidRetryHours, getAiVerifierUnavailableRetryMinutes, getAiVerifierUncertainRetryHours } from "@/ai/deal-verifier/config";
import type { DealVerifier, DealVerifierInput } from "@/ai/deal-verifier/types";
import type { CurrentPriceEvidence, ReferencePriceEvidence } from "@/ingestion/adapters/web-crawl/types";
import { persistNormalizedListingObservation, type ListingObservationErrorCode } from "@/ingestion/observe-listing";
import { computeDealEvidenceFingerprint } from "@/watcher/deal-evidence-fingerprint";
import type { DebugSampleBudget } from "@/watcher/debug-sample-budget";
import type { ExpensiveEvaluationBudget } from "@/watcher/expensive-evaluation-budget";
import type { DealJudgeEventType } from "@/watcher/types";

import { buildAiVerificationState, evaluateAiVerifierEligibility, type AiVerificationState, type AiVerifierPersistedVerdict } from "./ai-verification-state";
import { DEAL_ALGORITHM_VERSION } from "./config";
import { expireDeal, findExistingDeal, upsertQualifyingDeal } from "./repository";
import { findListingIdByProductUrl, loadListingAiVerificationById, patchDealReason, refreshDealFacts, saveListingAiVerification } from "./website-repository";
import type { DealEvidenceType } from "@/watcher/deal-filter";
import type { DealWatchRetailerContext, WatchProductCandidate } from "@/watcher/types";

export interface CreateVerifiedWebsiteDealCandidateInput {
  candidate: WatchProductCandidate;
  context: DealWatchRetailerContext;
  provenanceWatchUrl: string;
  discountPercent: number;
  savingsAmount: number;
  evidenceType: DealEvidenceType;
  /** Cheapskit's own previously observed price for this listing, when one exists — from src/watcher/known-listing-prices.ts, looked up by the CALLER before ingestion overwrites it. */
  previousObservedPrice: number | null;
  /** The card-local "-NN%" badge shown on the deal hub itself, when available — a retailer CLAIM, optional context only. */
  retailerDisplayedDiscountPercent: number | null;
  verifier: DealVerifier;
  /** Bounded "[deal-verifier] decision" sample budget, shared across a whole tick (verifier-observability follow-up, Part 2) — at most a few real log lines per tick, never one per candidate. Optional: omitted means nothing is ever logged (existing tests/callers that never pass one keep identical behavior). */
  verifierDecisionBudget?: DebugSampleBudget;
  /** Bounded "[deal-verifier] pre-call-exit" sample budget (production-diagnosis follow-up, Part 4) — separate from verifierDecisionBudget: this one samples candidates that PASSED the cheap filter but never reached (or never needed) a real verify() call at all. Optional: omitted means nothing is ever logged. */
  preCallExitBudget?: DebugSampleBudget;
  /**
   * Subrequest-exhaustion hardening follow-up — shared across a whole
   * scheduled invocation (never per-candidate). Checked ONLY once this
   * candidate is otherwise ELIGIBLE for a real AI call (factual persistence
   * and the deterministic fingerprint/cooldown check above both already ran
   * unconditionally — "CODE HANDLES FACTS" never waits on this budget).
   * When exhausted, DealVerifier.verify() is never called at all and this
   * candidate is deferred to a later tick rather than risking Cloudflare's
   * own "Too many subrequests" failure mid-chain (which previously could
   * strand a real DeepSeek verdict with no capacity left to persist it).
   * Optional: omitted (every existing caller/test) means unlimited, exactly
   * like the current behavior.
   */
  expensiveWorkBudget?: ExpensiveEvaluationBudget;
  /** Injectable for deterministic cooldown tests; defaults to the real wall clock. */
  now?: Date;
}

export type CreateVerifiedWebsiteDealCandidateResult =
  | { status: "candidate_upserted"; dealId: string; eventType: DealJudgeEventType }
  | { status: "active_refreshed"; dealId: string }
  | { status: "not_verified"; verdict: string; confidence: number; reason: string }
  | { status: "ai_unavailable"; reason: string }
  /** Verifier-hardening follow-up 2, Case 3 — same fingerprint, already VERIFIED. Zero AI calls, zero deal-row writes (the candidate/active lifecycle already exists, or never qualified). */
  | { status: "skipped_unchanged" }
  /** Case 4/5/6 — same fingerprint, a non-VERIFIED verdict's cooldown has not yet elapsed. */
  | { status: "retry_deferred"; nextEligibleAt: string }
  | { status: "no_listing" }
  | { status: "manual_takeover" }
  /**
   * Subrequest-exhaustion hardening follow-up — this candidate IS eligible
   * for a real AI call (unlike retry_deferred/skipped_unchanged, which are
   * about the FACTS not having changed), but the shared per-invocation
   * expensiveWorkBudget was already exhausted by earlier candidates this
   * SAME tick. DealVerifier was never called, ai_verification was never
   * touched (never AI_UNAVAILABLE — that status means AI WAS attempted and
   * failed) — the factual observation persisted just above this decision is
   * kept, and this exact candidate remains eligible again on a later tick.
   */
  | { status: "deferred" }
  /**
   * Production-diagnosis follow-up (ingestion visibility gap) — `code` is
   * persistNormalizedListingObservation()'s own ListingObservationErrorCode
   * (src/ingestion/observe-listing.ts); `reason` is its short, safe-to-log
   * message (e.g. the exact validation issues). Never a raw Supabase error
   * object, never the full listing payload. There is no separate
   * "listing_lookup_failed" status anymore: a successful observation
   * returns its listing id directly, so no second URL-based lookup step
   * exists to fail (production-diagnosis follow-up, ingestion-orchestration
   * boundary, Part 9).
   */
  | { status: "ingestion_failed"; code: ListingObservationErrorCode; reason: string };

/**
 * Bounded, SAFE sample of one real DealVerifier decision (verifier-
 * observability follow-up, Part 2) — bounded structured facts and the raw
 * verdict/confidence/reason only, never raw HTML, never the prompt/full
 * DealVerifierInput dump, never secrets.
 */
function logVerifierDecisionSample(
  candidate: WatchProductCandidate,
  input: DealVerifierInput,
  verdict: { verdict: string; confidence: number; reason: string }
): void {
  console.log("[deal-verifier] decision", {
    title: candidate.title,
    currentPrice: input.currentPrice,
    referencePrice: input.referencePrice,
    previousObservedPrice: input.previousObservedPrice,
    currentPriceEvidence: input.currentPriceEvidence,
    referencePriceEvidence: input.referencePriceEvidence,
    verdict: verdict.verdict,
    confidence: verdict.confidence,
    reason: verdict.reason,
  });
}

/**
 * Maps persistNormalizedListingObservation()'s own ListingObservationErrorCode
 * (src/ingestion/observe-listing.ts) to a short human-readable pipeline
 * stage — never a new error taxonomy, just a coarser label for a quick
 * "where did this fail" read at a glance. Narrower than the old
 * IngestionErrorCode mapping (production-diagnosis follow-up, ingestion-
 * orchestration boundary, Part 19): once factual observation no longer
 * runs through runIngestion() at all, "run"/"normalize"/adapter-load-level
 * failures are no longer possible states here — there is no adapter, no
 * `import_runs` row, and no per-item normalize step (the watcher's listing
 * is already normalized before this is ever called).
 */
function stageForListingObservationErrorCode(code: ListingObservationErrorCode): string {
  switch (code) {
    case "validation_failed":
      return "validation";
    case "unknown_marketplace":
      return "marketplace";
    case "persist_failed":
      return "persist";
  }
}

/**
 * Bounded, SAFE sample of one real factual-observation failure (production-
 * diagnosis follow-up, Part 2/19) — the narrow reason
 * persistNormalizedListingObservation() already computed, never a raw
 * Supabase error object, never the full listing payload, never raw HTML.
 */
function logWebsiteIngestionFailureSample(
  candidate: WatchProductCandidate,
  detail: { stage: string; code: ListingObservationErrorCode; reason: string }
): void {
  console.log("[website-ingestion] failed", {
    title: candidate.title,
    productUrl: candidate.productUrl,
    currentPrice: candidate.currentPrice,
    referencePrice: candidate.referencePrice,
    stage: detail.stage,
    code: detail.code,
    reason: detail.reason,
  });
}

/**
 * Bounded, SAFE sample of one candidate that PASSED the cheap deterministic
 * filter but never reached (or never needed) a real DealVerifier.verify()
 * call this tick (production-diagnosis follow-up, Part 4) — covers every
 * early-return status in this file EXCEPT manual_takeover (which happens
 * AFTER a real verify() call already logged via logVerifierDecisionSample
 * above, so it is not a "pre-call" exit at all) and ingestion_failed (which
 * gets its own richer logWebsiteIngestionFailureSample above instead).
 * Bounded product facts only, never raw HTML/the full ai_verification
 * JSON/secrets/cookies/headers.
 */
function logPreCallExitSample(
  candidate: WatchProductCandidate,
  status: string,
  listingIdPresent: boolean,
  priorState: AiVerificationState | null,
  fingerprint: string | null,
  nextEligibleAt: string | null
): void {
  console.log("[deal-verifier] pre-call-exit", {
    title: candidate.title,
    url: candidate.productUrl,
    currentPrice: candidate.currentPrice,
    referencePrice: candidate.referencePrice,
    status,
    listingIdPresent,
    aiVerificationStatePresent: priorState !== null,
    fingerprintChanged: priorState !== null && fingerprint !== null ? fingerprint !== priorState.fingerprint : null,
    nextEligibleAt,
  });
}

function deriveEventType(existingDealFound: boolean, previousObservedPrice: number | null): DealJudgeEventType {
  if (existingDealFound) {
    return "PRICE_DROP";
  }

  return previousObservedPrice !== null ? "REACTIVATION" : "NEW_DEAL";
}

export async function createVerifiedWebsiteDealCandidate(
  input: CreateVerifiedWebsiteDealCandidateInput
): Promise<CreateVerifiedWebsiteDealCandidateResult> {
  const { candidate } = input;
  const now = input.now ?? new Date();

  if (!candidate.listing || candidate.currentPrice === null) {
    if (input.preCallExitBudget?.canSample()) {
      logPreCallExitSample(candidate, "no_listing", false, null, null, null);
      input.preCallExitBudget.recordSample();
    }

    return { status: "no_listing" };
  }

  // Verifier-hardening follow-up Part 7/8 + ingestion-orchestration boundary
  // follow-up: CODE handles facts, AI handles meaning. A real, price-
  // observable detail-page observation is persisted through the shared
  // normalized-listing persistence boundary UNCONDITIONALLY, before AI ever
  // runs — this does not create a candidate/active deal by itself (that
  // still requires a VERIFIED verdict below), it only records the factual
  // product/listing/price_history observation. Deliberately NOT
  // runIngestion(): that engine's `import_runs` row + one-inflight-per-
  // source lock (0007_import_overlap_guard.sql) exist for a batch/feed
  // import, not a continuous per-product observation — see this module's
  // own top-of-file doc. Failure here still ends the whole call (no
  // verifier call wasted on a listing that never actually got recorded),
  // and — unlike the old handoff — a success here returns the listing id
  // DIRECTLY, so no separate URL-based lookup step exists to fail.
  const observation = await persistNormalizedListingObservation(candidate.listing);

  if (!observation.ok) {
    if (input.preCallExitBudget?.canSample()) {
      logWebsiteIngestionFailureSample(candidate, {
        stage: stageForListingObservationErrorCode(observation.code),
        code: observation.code,
        reason: observation.reason,
      });
      input.preCallExitBudget.recordSample();
    }

    return { status: "ingestion_failed", code: observation.code, reason: observation.reason };
  }

  const listingId = observation.listingId;

  // Verifier-hardening follow-up 2 — reads the SAME listing's PRIOR
  // ai_verification state BY ID (never re-derived from current_price/
  // original_price/stock_status — those are factual columns, a completely
  // separate concern from what AI already decided; see ai-verification-
  // state.ts's own doc).
  const priorState = await loadListingAiVerificationById(listingId);

  // Part 6 evidence-type override: Path A ("OBSERVED_DROP") means the
  // "reference" the filter actually qualified against was Cheapskit's OWN
  // previousObservedPrice, never candidate.referencePrice — the verifier
  // must be told that explicitly (PREVIOUS_OBSERVED_PRICE), never left to
  // infer it, and never shown the raw extraction-derived
  // referencePriceEvidence in that case (it would describe a DIFFERENT,
  // possibly entirely absent, number).
  const referencePriceEvidence: ReferencePriceEvidence | null =
    input.evidenceType === "OBSERVED_DROP" ? "PREVIOUS_OBSERVED_PRICE" : (candidate.referencePriceEvidence ?? null);
  const currentPriceEvidence: CurrentPriceEvidence | null = candidate.currentPriceEvidence ?? null;

  const fingerprint = computeDealEvidenceFingerprint({
    identity: candidate.productUrl,
    currentPrice: candidate.currentPrice,
    referencePrice: candidate.referencePrice,
    previousObservedPrice: input.previousObservedPrice,
    availability: candidate.availability,
    currentPriceEvidence,
    referencePriceEvidence,
  });

  const eligibility = evaluateAiVerifierEligibility(now, fingerprint, priorState);

  if (!eligibility.eligible) {
    if (eligibility.reason === "skip_verified") {
      if (input.preCallExitBudget?.canSample()) {
        logPreCallExitSample(candidate, "skipped_unchanged", true, priorState, fingerprint, null);
        input.preCallExitBudget.recordSample();
      }

      return { status: "skipped_unchanged" };
    }

    if (input.preCallExitBudget?.canSample()) {
      logPreCallExitSample(candidate, "retry_deferred", true, priorState, fingerprint, eligibility.nextEligibleAt);
      input.preCallExitBudget.recordSample();
    }

    return { status: "retry_deferred", nextEligibleAt: eligibility.nextEligibleAt ?? now.toISOString() };
  }

  // Subrequest-exhaustion hardening follow-up: this candidate WOULD call
  // DeepSeek right now (facts persisted, eligibility confirmed) — but only
  // if there is still reserved capacity in THIS invocation for the whole
  // chain a real call commits to (verify() + saveListingAiVerification() +,
  // when VERIFIED, the deal-row write below). Reserving BEFORE calling
  // verify() — never after — is what prevents the exact production failure
  // this follows up on: a DeepSeek call succeeding with nothing left to
  // persist its own verdict.
  if (input.expensiveWorkBudget && !input.expensiveWorkBudget.canEvaluate()) {
    if (input.preCallExitBudget?.canSample()) {
      logPreCallExitSample(candidate, "deferred", true, priorState, fingerprint, null);
      input.preCallExitBudget.recordSample();
    }

    return { status: "deferred" };
  }

  input.expensiveWorkBudget?.recordEvaluation();

  // Production incident follow-up: previousObservedPrice is NOT the
  // qualification basis for a RETAILER_REFERENCE candidate (referencePrice
  // is) — sending it anyway, sitting right next to currentPrice, is exactly
  // what let a coincidental previousObservedPrice===currentPrice equality
  // get misread by the model as "no observed drop, therefore invalid",
  // even with the prose prompt explaining the distinction. Structurally
  // removing the ambiguity (rather than relying on prose alone) by
  // withholding it from THIS call for that evidence type — never a
  // qualification input it, never used to verify that claim — while
  // Cheapskit's own real historical value stays exactly where it already
  // was: persisted separately (deals.reason.previousObservedPrice via
  // patchDealReason below, and the fingerprint above, both still use the
  // real input.previousObservedPrice, completely unaffected). OBSERVED_DROP
  // is unchanged: previousObservedPrice remains the qualification basis
  // there, so it is always sent for that evidence type.
  const verifierPreviousObservedPrice = input.evidenceType === "OBSERVED_DROP" ? input.previousObservedPrice : null;

  const verifierInput: DealVerifierInput = {
    productTitle: candidate.title,
    retailerName: input.context.retailerName,
    productUrl: candidate.productUrl,
    sourceDealHubUrl: input.provenanceWatchUrl,
    // CODE HANDLES FACTS, AI HANDLES MEANING: the deterministic evidence
    // path deal-filter.ts already decided — never left for the model to
    // infer from the prices/evidence tiers alone.
    evidenceType: input.evidenceType,
    currentPrice: candidate.currentPrice,
    referencePrice: candidate.referencePrice,
    previousObservedPrice: verifierPreviousObservedPrice,
    currency: candidate.currency,
    currentPriceEvidence,
    referencePriceEvidence,
    calculatedSavings: input.savingsAmount,
    calculatedDiscountPercent: input.discountPercent,
    retailerDisplayedDiscountPercent: input.retailerDisplayedDiscountPercent,
    availability: candidate.availability,
    evidence: {
      currentPriceObserved: true,
      referencePriceObserved: candidate.referencePrice !== null,
      previousPriceObserved: verifierPreviousObservedPrice !== null,
      // Reachable only via a watch page that already passed
      // assessDealWatchTarget's deterministic qualification (Part D/H of
      // Promo Discovery) — always true at this call site.
      appearedOnValidatedDealHub: true,
      originalPriceLabelObserved: candidate.referencePrice !== null,
    },
    extractedLabels: [],
  };

  const outcome = await input.verifier.verify(verifierInput);

  if (outcome.status === "not_configured" || outcome.status === "unavailable") {
    const reason = outcome.status === "not_configured" ? "not_configured" : outcome.reason;

    await saveListingAiVerification(
      listingId,
      buildAiVerificationState({
        fingerprint,
        verdict: "AI_UNAVAILABLE",
        confidence: null,
        reason,
        verifiedAt: now,
        nextEligibleAt: new Date(now.getTime() + getAiVerifierUnavailableRetryMinutes() * 60_000),
        provider: null,
        model: null,
      })
    );

    return { status: "ai_unavailable", reason };
  }

  if (input.verifierDecisionBudget?.canSample()) {
    logVerifierDecisionSample(candidate, verifierInput, outcome.verdict);
    input.verifierDecisionBudget.recordSample();
  }

  const minConfidence = getAiDealVerifierMinConfidence();
  const isOperationallyVerified = outcome.verdict.verdict === "VERIFIED" && outcome.verdict.confidence >= minConfidence;

  // "VERIFIED but below the configured minimum confidence" is persisted as
  // UNCERTAIN for retry purposes (task's own explicit instruction) — the
  // raw model verdict/confidence is kept in the reason text so Admin/
  // debugging can still see DeepSeek actually said VERIFIED at a low
  // confidence, rather than silently relabeling it.
  const persistedVerdict: AiVerifierPersistedVerdict =
    outcome.verdict.verdict === "INVALID" ? "INVALID" : isOperationallyVerified ? "VERIFIED" : "UNCERTAIN";
  const persistedReason =
    outcome.verdict.verdict === "VERIFIED" && !isOperationallyVerified
      ? `VERIFIED at confidence ${outcome.verdict.confidence} (below threshold ${minConfidence}): ${outcome.verdict.reason}`
      : outcome.verdict.reason;
  const nextEligibleAt =
    persistedVerdict === "VERIFIED"
      ? null
      : new Date(
          now.getTime() +
            (persistedVerdict === "INVALID" ? getAiVerifierInvalidRetryHours() * 3_600_000 : getAiVerifierUncertainRetryHours() * 3_600_000)
        );

  await saveListingAiVerification(
    listingId,
    buildAiVerificationState({
      fingerprint,
      verdict: persistedVerdict,
      confidence: outcome.verdict.confidence,
      reason: persistedReason,
      verifiedAt: now,
      nextEligibleAt,
      provider: outcome.usage.aiProvider,
      model: outcome.usage.aiModel,
    })
  );

  if (!isOperationallyVerified) {
    return {
      status: "not_verified",
      verdict: outcome.verdict.verdict,
      confidence: outcome.verdict.confidence,
      reason: outcome.verdict.reason,
    };
  }

  const existing = await findExistingDeal(listingId);

  if (existing && existing.managementSource === "manual") {
    return { status: "manual_takeover" };
  }

  // Root-cause fix (second-stage "Price recovered" false-expiry follow-up):
  // the stored `deals.reference_price` MUST reflect whichever evidence path
  // actually qualified this candidate (input.evidenceType), never blindly
  // prefer previousObservedPrice regardless of it. A previousObservedPrice
  // that merely equals currentPrice (no genuine drop — exactly why
  // deal-filter.ts's Path A did NOT qualify this candidate) is NOT a valid
  // reference for a RETAILER_REFERENCE candidate; using it anyway silently
  // corrupts `deals.reference_price` to a value <= currentPrice, which then
  // makes the SECOND-stage re-verification (verify-website-candidate.ts)
  // compare the fresh price against a bogus, already-non-qualifying
  // reference and incorrectly expire it as "price recovered" — see that
  // module's own doc for the other half of this fix.
  const referenceUsed =
    input.evidenceType === "OBSERVED_DROP"
      ? (input.previousObservedPrice ?? candidate.referencePrice ?? candidate.currentPrice)
      : (candidate.referencePrice ?? input.previousObservedPrice ?? candidate.currentPrice);
  const nowIso = now.toISOString();

  // Part 21: a fresh, still-qualifying observation on an ALREADY active
  // deal must simply refresh its numeric facts and stay active — never
  // downgrade it back to "candidate" (which would force it through
  // independent re-verification and Judge scoring all over again) and
  // never reset the score the Judge already assigned it.
  if (existing && existing.status === "active") {
    await refreshDealFacts(existing.id, {
      currentPrice: candidate.currentPrice,
      referencePrice: referenceUsed,
      savingsAmount: input.savingsAmount,
      discountPercent: input.discountPercent,
    });

    await patchDealReason(existing.id, {
      evidenceType: input.evidenceType,
      eventType: "PRICE_DROP",
      previousObservedPrice: input.previousObservedPrice,
      retailerReferencePrice: candidate.referencePrice,
      aiVerifier: {
        verdict: outcome.verdict.verdict,
        confidence: outcome.verdict.confidence,
        reason: outcome.verdict.reason,
        verifiedAt: nowIso,
      },
    });

    return { status: "active_refreshed", dealId: existing.id };
  }

  const dealId = await upsertQualifyingDeal(
    {
      listingId,
      status: "candidate",
      score: 0,
      currentPrice: candidate.currentPrice,
      referencePrice: referenceUsed,
      savingsAmount: input.savingsAmount,
      discountPercent: input.discountPercent,
      reason: {
        algorithmVersion: DEAL_ALGORITHM_VERSION,
        previousPrice: referenceUsed,
        currentPrice: candidate.currentPrice,
        savingsAmount: input.savingsAmount,
        discountPercent: input.discountPercent,
        components: { priceDrop: 0, savings: 0, rating: 0, reviews: 0 },
      },
    },
    existing
  );

  const eventType = deriveEventType(existing !== null, input.previousObservedPrice);

  await patchDealReason(dealId, {
    evidenceType: input.evidenceType,
    eventType,
    previousObservedPrice: input.previousObservedPrice,
    retailerReferencePrice: candidate.referencePrice,
    aiVerifier: {
      verdict: outcome.verdict.verdict,
      confidence: outcome.verdict.confidence,
      reason: outcome.verdict.reason,
      verifiedAt: nowIso,
    },
  });

  return { status: "candidate_upserted", dealId, eventType };
}

export type ExpireNonQualifyingWebsiteDealResult = "expired" | "no_deal" | "not_found";

/**
 * Part 21/23's other half of continuous revalidation: a fresh, GENUINE
 * detail-page observation (never a fetch failure — see this function's own
 * call site in process-watch-target.ts, reached only when
 * inspectCandidateProductPage succeeded but passesCheapDealFilter then
 * failed) whose price no longer supports a deal. Purely deterministic —
 * no AI call, since "the price recovered" is a hard fact, not a judgment
 * call. Expires WHATEVER automated deal currently exists for this product
 * (`candidate` or `active`), reusing the SAME expireDeal() the rest of the
 * deal engine already uses — never a second expiry path.
 *
 * `not_found` (never ingested at all) and `no_deal` (ingested, but no
 * candidate/active deal exists — the overwhelming majority of filtered-out
 * products) are both no-ops, not errors: most products this is called for
 * were never a deal in the first place.
 */
export async function expireNonQualifyingWebsiteDeal(productUrl: string): Promise<ExpireNonQualifyingWebsiteDealResult> {
  const listingId = await findListingIdByProductUrl(productUrl);

  if (!listingId) {
    return "not_found";
  }

  const existing = await findExistingDeal(listingId);

  if (!existing || existing.managementSource === "manual") {
    return "no_deal";
  }

  await expireDeal(existing);

  return "expired";
}
