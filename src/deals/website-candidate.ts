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
 *   handOffDealWatchCandidates() (EXISTING, reused verbatim — writes
 *     listings/price_history) FIRST, unconditionally, for every candidate
 *     that reaches here with a price-observable listing (Part 7: factual
 *     ingestion is never gated on AI, and keeps building price_history even
 *     when the verdict below ends up UNCERTAIN/INVALID/unavailable) ->
 *   findListingForAiVerification() — ONE read of the just-ingested listing's
 *     id AND its PRIOR ai_verification state (never re-derived from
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
import { computeDealEvidenceFingerprint } from "@/watcher/deal-evidence-fingerprint";
import type { DebugSampleBudget } from "@/watcher/debug-sample-budget";
import type { DealJudgeEventType } from "@/watcher/types";

import { buildAiVerificationState, evaluateAiVerifierEligibility, type AiVerificationState, type AiVerifierPersistedVerdict } from "./ai-verification-state";
import { DEAL_ALGORITHM_VERSION } from "./config";
import { expireDeal, findExistingDeal, upsertQualifyingDeal } from "./repository";
import { findListingForAiVerification, findListingIdByProductUrl, patchDealReason, refreshDealFacts, saveListingAiVerification } from "./website-repository";
import type { DealEvidenceType } from "@/watcher/deal-filter";
import { handOffDealWatchCandidates } from "@/watcher/handoff";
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
   * Production-diagnosis follow-up (ingestion visibility gap) — `code` is
   * the same IngestionErrorCode the ingestion engine itself already records
   * in `import_errors.error_code` (src/ingestion/types.ts); `reason` is its
   * short, safe-to-log message (e.g. the exact validation issues). Never a
   * raw Supabase error object, never the full listing payload.
   */
  | { status: "ingestion_failed"; code: string; reason: string }
  | { status: "listing_lookup_failed" };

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
 * Maps the ingestion engine's own IngestionErrorCode (src/ingestion/
 * types.ts, already recorded verbatim in `import_errors.error_code`) to a
 * short human-readable pipeline stage — never a new error taxonomy, just a
 * coarser grouping of the SAME codes for a quick "where did this fail"
 * read at a glance.
 */
function stageForIngestionErrorCode(code: string): string {
  switch (code) {
    case "normalize_failed":
      return "normalize";
    case "validation_failed":
      return "validation";
    case "unknown_marketplace":
      return "marketplace";
    case "persist_failed":
      return "persist";
    case "source_not_found":
    case "source_inactive":
    case "load_failed":
    case "run_failed":
      return "run";
    default:
      return "unknown";
  }
}

/**
 * Bounded, SAFE sample of one real ingestion failure (production-diagnosis
 * follow-up, Part 2) — the narrow reason handOffDealWatchCandidates()/
 * runIngestion() already computed (src/ingestion/ingest.ts's own
 * IngestionIssue), never a raw Supabase error object, never the full
 * listing payload, never raw HTML.
 */
function logWebsiteIngestionFailureSample(
  candidate: WatchProductCandidate,
  detail: { stage: string; code: string; reason: string }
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

  // Verifier-hardening follow-up Part 7/8: CODE handles facts, AI handles
  // meaning. A real, price-observable detail-page observation is persisted
  // through the EXISTING ingestion engine unconditionally, before AI ever
  // runs — this does not create a candidate/active deal by itself (that
  // still requires a VERIFIED verdict below), it only records the factual
  // product/listing/price_history observation exactly as any other source
  // already does. Failure here still ends the whole call (no verifier call
  // wasted on a listing that never actually got recorded).
  const ingestionResult = await handOffDealWatchCandidates({ sourceSlug: input.context.sourceSlug }, [candidate.listing]);

  if (!ingestionResult || ingestionResult.processed === 0) {
    // Production-diagnosis follow-up (Part 2): handOffDealWatchCandidates()
    // -> runIngestion() already computes a narrow, typed reason for every
    // rejected item (or a run-level failure) — surface THAT verbatim rather
    // than the previous bare "ingestion_failed" with no further detail.
    // `errors[0]` is the right (and only) one to read here: this call site
    // always hands runIngestion exactly one item, so at most one item-level
    // issue can exist, and a run-level failure (e.g. source_not_found)
    // populates the same array the identical way.
    const firstError = ingestionResult?.errors[0] ?? null;
    const code = firstError?.code ?? "run_failed";
    const reason = firstError?.message ?? (ingestionResult ? `ingestion run ended with status "${ingestionResult.status}"` : "handOffDealWatchCandidates returned no result");

    if (input.preCallExitBudget?.canSample()) {
      logWebsiteIngestionFailureSample(candidate, { stage: stageForIngestionErrorCode(code), code, reason });
      input.preCallExitBudget.recordSample();
    }

    return { status: "ingestion_failed", code, reason };
  }

  // Verifier-hardening follow-up 2 — ONE read for both the listing id and
  // its PRIOR ai_verification state, never a bare id lookup: factual price
  // persistence (above) and AI-decision persistence are separate concerns,
  // and this is the read that keeps them separate (see this module's own
  // doc, "VERY IMPORTANT ORDERING" in the task this shipped under).
  const listing = await findListingForAiVerification(candidate.productUrl);

  if (!listing) {
    if (input.preCallExitBudget?.canSample()) {
      logPreCallExitSample(candidate, "listing_lookup_failed", false, null, null, null);
      input.preCallExitBudget.recordSample();
    }

    return { status: "listing_lookup_failed" };
  }

  const { id: listingId, aiVerification: priorState } = listing;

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

  const verifierInput: DealVerifierInput = {
    productTitle: candidate.title,
    retailerName: input.context.retailerName,
    productUrl: candidate.productUrl,
    sourceDealHubUrl: input.provenanceWatchUrl,
    currentPrice: candidate.currentPrice,
    referencePrice: candidate.referencePrice,
    previousObservedPrice: input.previousObservedPrice,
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
      previousPriceObserved: input.previousObservedPrice !== null,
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

  const referenceUsed = input.previousObservedPrice ?? candidate.referencePrice ?? candidate.currentPrice;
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
