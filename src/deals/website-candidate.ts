/**
 * createVerifiedWebsiteDealCandidate — Step 1's cold-start-closing,
 * AI-gated website deal candidate creation (Part 6/7/8). This is THE one
 * place a web-crawl-sourced `deals` row is ever created or refreshed —
 * source-policy.ts now excludes web-crawl listings from evaluateDeals()
 * entirely (see that file's own Step 1 doc) specifically so this is the
 * ONLY path, never a second competing one.
 *
 * Called from the watcher (src/watcher/process-watch-target.ts) in place
 * of the old no-op DealJudge call, for every candidate that already
 * cleared the deterministic passesCheapDealFilter gate (Part 6). Flow:
 *
 *   build compact DealVerifierInput -> DealVerifier.verify() ->
 *   not VERIFIED (or confidence below threshold) -> stop, ZERO writes,
 *     candidate stays exactly as it was (Part 6/14: "do not create/
 *     activate a deal from AI uncertainty") ->
 *   VERIFIED -> handOffDealWatchCandidates() (EXISTING, reused verbatim —
 *     writes listings/price_history, never a second write path) -> look up
 *     the just-ingested listing id -> findExistingDeal() -> one of:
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
 * verdict only ever decides WHETHER those functions get called.
 */

import "server-only";

import { getAiDealVerifierMinConfidence } from "@/ai/deal-verifier/config";
import type { DealVerifier, DealVerifierInput } from "@/ai/deal-verifier/types";
import type { DealJudgeEventType } from "@/watcher/types";

import { DEAL_ALGORITHM_VERSION } from "./config";
import { expireDeal, findExistingDeal, upsertQualifyingDeal } from "./repository";
import { findListingIdByProductUrl, patchDealReason, refreshDealFacts } from "./website-repository";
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
}

export type CreateVerifiedWebsiteDealCandidateResult =
  | { status: "candidate_upserted"; dealId: string; eventType: DealJudgeEventType }
  | { status: "active_refreshed"; dealId: string }
  | { status: "not_verified"; verdict: string; confidence: number; reason: string }
  | { status: "ai_unavailable"; reason: string }
  | { status: "no_listing" }
  | { status: "manual_takeover" }
  | { status: "ingestion_failed" }
  | { status: "listing_lookup_failed" };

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

  if (!candidate.listing || candidate.currentPrice === null) {
    return { status: "no_listing" };
  }

  const verifierInput: DealVerifierInput = {
    productTitle: candidate.title,
    retailerName: input.context.retailerName,
    productUrl: candidate.productUrl,
    sourceDealHubUrl: input.provenanceWatchUrl,
    currentPrice: candidate.currentPrice,
    referencePrice: candidate.referencePrice,
    previousObservedPrice: input.previousObservedPrice,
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

  if (outcome.status === "not_configured") {
    return { status: "ai_unavailable", reason: "not_configured" };
  }

  if (outcome.status === "unavailable") {
    return { status: "ai_unavailable", reason: outcome.reason };
  }

  const minConfidence = getAiDealVerifierMinConfidence();

  if (outcome.verdict.verdict !== "VERIFIED" || outcome.verdict.confidence < minConfidence) {
    return {
      status: "not_verified",
      verdict: outcome.verdict.verdict,
      confidence: outcome.verdict.confidence,
      reason: outcome.verdict.reason,
    };
  }

  const ingestionResult = await handOffDealWatchCandidates({ sourceSlug: input.context.sourceSlug }, [candidate.listing]);

  if (!ingestionResult || ingestionResult.processed === 0) {
    return { status: "ingestion_failed" };
  }

  const listingId = await findListingIdByProductUrl(candidate.productUrl);

  if (!listingId) {
    return { status: "listing_lookup_failed" };
  }

  const existing = await findExistingDeal(listingId);

  if (existing && existing.managementSource === "manual") {
    return { status: "manual_takeover" };
  }

  const referenceUsed = input.previousObservedPrice ?? candidate.referencePrice ?? candidate.currentPrice;
  const nowIso = new Date().toISOString();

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
