/**
 * Website deal candidate verification — Phase 6 MVP, extended Step 1
 * (Part 9/10/11/12/15): admin-triggered ("Verify Deal") AND, per Part 9,
 * the automatic scheduler's own due-candidate pass
 * (src/operations/scheduler/run-due-website-deal-verifications.ts) both
 * call this SAME function — one verification engine, never two.
 *
 * A thin layer AROUND the existing deal engine, never a redesign of it
 * (task item 1):
 *   - score.ts, discount/savings thresholds, and assessDeal() are untouched
 *     and imported as-is — called exactly the same way evaluateDeals()
 *     already calls them.
 *   - The fetch/extraction stack is the SAME one collector.ts uses
 *     (safeFetchText + extractProductFromHtml) — no second scraper, no
 *     browser automation, no anti-bot bypass.
 *   - Promotion writes through repository.ts's own conditional update
 *     (promoteVerifiedCandidateToActive), then hands the result to the SAME
 *     autoQueueSocialCandidatesForActivatedDeals() evaluateDeals() already
 *     uses — the social pipeline is never touched or duplicated.
 *
 * verifyWebsiteDealCandidate(dealId) flow (Step 1):
 *
 *   load candidate (fresh) -> eligibility check -> re-fetch productUrl ->
 *   extract -> identity/confirmation/price checks -> fresh deterministic
 *   qualification (assessDeal against Cheapskit's OWN stored reference
 *   price, never the retailer's referencePrice/RRP) -> one of:
 *
 *     no longer qualifies -> expireDeal() (existing lifecycle, unmodified) ->
 *       outcome "expired"
 *     identity/currency mismatch -> reported, nothing else touched ->
 *       outcome "failed"
 *     still qualifies -> DealJudge.evaluate() (Part 9: "continue to
 *       DealJudge") -> refreshDealFacts() syncs the deal's own stored
 *       numbers to this fresh observation -> patchDealReason() records the
 *       aiJudge verdict -> one of:
 *         STRONG_DEAL + score >= threshold -> promoteVerifiedCandidateToActive()
 *           -> social queue (Part 15's full auto-activation gate)
 *         IGNORE -> rejectDealAsNotWorthPublishing() (Part 16: reuses the
 *           existing `rejected` status, never a new one)
 *         WATCH (or STRONG_DEAL below threshold, or AI unavailable) ->
 *           remains `candidate`, retried on a later tick (Part 14: AI
 *           failure must never activate/reject, only retain state)
 *     inconclusive -> fetch/extraction/price-availability problem; NOTHING
 *       is written — no promotion, no expiry, no ingestion, no AI call.
 *       An admin (or the next scheduler tick) may retry later.
 *
 * No new table, no new deal-verification columns — every Step 1 addition
 * (aiVerifier/aiJudge/evidenceType/eventType) lives in the EXISTING
 * `deals.reason` jsonb (Part 16/39), via website-repository.ts's
 * patchDealReason/rejectDealAsNotWorthPublishing/refreshDealFacts.
 */

import "server-only";

import { getAiDealJudgeMinScore } from "@/ai/deal-judge/config";
import { createDeepSeekDealJudge } from "@/ai/deal-judge/deepseek-judge";
import {
  insertPriceHistory,
  persistListing,
  resolveMerchantId,
  shouldRecordPriceHistorySnapshot,
  validateListing,
  type NormalizedListing,
} from "@/ingestion";
import { checkWebCrawlSourceReadiness } from "@/ingestion/adapters/web-crawl/configuration";
import { DEFAULT_DISCOVERY_LIMITS } from "@/ingestion/adapters/web-crawl/discovery/config";
import { createSingleFetchBudget, safeFetchText, type FetchBudget } from "@/ingestion/adapters/web-crawl/discovery/fetch";
import { extractProductFromHtml } from "@/ingestion/adapters/web-crawl/extract";
import { normalizeRetailerCatalogItem } from "@/ingestion/adapters/web-crawl/normalize";
import type { PriceObservation, RetailerCatalogItem } from "@/ingestion/adapters/web-crawl/types";
import { autoQueueSocialCandidatesForActivatedDeals } from "@/social/automation/queue-service";
import type { DealJudge, DealJudgeEvidenceType, DealJudgeInput, DealJudgeVerdictLabel } from "@/watcher/types";

import {
  expireDeal,
  loadWebsiteCandidateForVerification,
  promoteVerifiedCandidateToActive,
  type ExistingDealRow,
  type WebsiteCandidateForVerification,
} from "./repository";
import { assessDeal } from "./score";
import { patchDealReason, refreshDealFacts, rejectDealAsNotWorthPublishing } from "./website-repository";

const WEB_CRAWL_SOURCE_TYPE_LITERAL = "web-crawl";

export type VerificationEligibilityFailureReason =
  | "not_found"
  | "not_candidate"
  | "not_automated"
  | "not_website_source"
  | "listing_inactive"
  | "source_inactive"
  | "source_misconfigured";

/**
 * Step 1: reflects the deal's actual database effect, not just "did the
 * discount check out" — see this module's own doc for the full
 * outcome->action mapping. `expired` (price recovered, deal retired) is
 * kept distinct from `failed` (identity/currency mismatch — nothing
 * written) specifically so a scheduler-level `dealsExpired` observability
 * counter (Part 32) can count it without string-matching a reason.
 */
export type VerificationOutcome = "activated" | "watch" | "rejected" | "expired" | "failed" | "inconclusive";

/** Concise, admin-safe facts — every field the admin UI needs (task item 10), never a raw error message or HTML. */
export interface VerificationFacts {
  previousObservedPrice: number | null;
  candidatePrice: number;
  refetchedPrice: number | null;
  productConfirmed: boolean | null;
  identityMatched: boolean | null;
  /** Set only once the deterministic re-check passed and DealJudge actually ran (Part 10-12). */
  judgeVerdict: DealJudgeVerdictLabel | null;
  judgeScore: number | null;
}

export interface VerificationResult {
  outcome: VerificationOutcome;
  /** Short, human-safe explanation — e.g. "price recovered", "AI judged WATCH", "fetch failed", "product identity mismatch". */
  reason: string;
  facts: VerificationFacts;
  /** True only when outcome === "activated" AND the conditional promotion write actually succeeded. */
  promoted: boolean;
}

export type VerifyWebsiteDealCandidateResult =
  | { status: "ok"; result: VerificationResult }
  | { status: "not_eligible"; reason: VerificationEligibilityFailureReason };

export interface VerifyWebsiteDealCandidateOptions {
  judge?: DealJudge;
}

const EMPTY_FACTS: VerificationFacts = {
  previousObservedPrice: null,
  candidatePrice: 0,
  refetchedPrice: null,
  productConfirmed: null,
  identityMatched: null,
  judgeVerdict: null,
  judgeScore: null,
};

function checkEligibility(candidate: WebsiteCandidateForVerification): VerificationEligibilityFailureReason | null {
  if (candidate.dealStatus !== "candidate") {
    return "not_candidate";
  }

  if (candidate.managementSource !== "automated") {
    return "not_automated";
  }

  if (candidate.sourceType !== WEB_CRAWL_SOURCE_TYPE_LITERAL) {
    return "not_website_source";
  }

  if (!candidate.listingIsActive) {
    return "listing_inactive";
  }

  if (!candidate.sourceIsActive) {
    return "source_inactive";
  }

  return null;
}

/** Fresh, single-page fetch — reuses collector.ts's exact fetch budget/timeout/redirect/size limits, just scoped to ONE request instead of a batch. */
async function refetchProductPage(productUrl: string, hostname: string) {
  const budget: FetchBudget = createSingleFetchBudget(DEFAULT_DISCOVERY_LIMITS.maxRedirects);

  return safeFetchText({
    url: productUrl,
    scopeHostname: hostname,
    acceptedContentTypes: ["text/html", "application/xhtml+xml"],
    budget,
    timeoutMs: DEFAULT_DISCOVERY_LIMITS.requestTimeoutMs,
    maxRedirects: DEFAULT_DISCOVERY_LIMITS.maxRedirects,
    maxResponseBytes: DEFAULT_DISCOVERY_LIMITS.maxResponseBytes,
    operation: "product_detail",
  });
}

function readOptionalString(reason: Record<string, unknown> | null, key: string): string | undefined {
  const value = reason?.[key];

  return typeof value === "string" ? value : undefined;
}

/**
 * Second-stage evidence-threading follow-up: reads a NUMERIC fact
 * createVerifiedWebsiteDealCandidate() already patched into `deals.reason`
 * (Part 16/39's own "reuse the existing reason jsonb" convention) — used
 * here to recover Cheapskit's own true previousObservedPrice (which is
 * DISTINCT from `deals.reference_price`/candidate.previousObservedPrice:
 * that column now always holds whichever price actually qualified this
 * candidate — the retailer's own reference for a RETAILER_REFERENCE
 * candidate, never Cheapskit's own, possibly-unrelated, prior observation —
 * see website-candidate.ts's own referenceUsed doc).
 */
function readOptionalNumber(reason: Record<string, unknown> | null, key: string): number | null {
  const value = reason?.[key];

  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function toExistingDealRow(candidate: WebsiteCandidateForVerification): ExistingDealRow {
  return {
    id: candidate.dealId,
    status: candidate.dealStatus,
    startsAt: candidate.dealStartsAt,
    managementSource: candidate.managementSource,
  };
}

/**
 * Persists a re-fetched price that DIFFERS from the deal's own recorded
 * price into `listings`/`price_history` through the SAME ingestion
 * persistence path collector.ts uses (never a second write path) — keeps
 * `listings.current_price` in sync with the fresh observation the deal's
 * own numbers (refreshDealFacts, right after this call) are about to
 * reflect, since public deal pages display `listings.current_price`, not
 * `deals.current_price` (see src/lib/deals/public-deals.ts). Best-effort:
 * a failure here still lets verification continue — the worst case is a
 * cosmetic mismatch on the public card until the next normal watcher pass,
 * never a wrong deal decision.
 */
async function refreshListingPriceObservation(
  candidate: WebsiteCandidateForVerification,
  item: RetailerCatalogItem,
  price: PriceObservation
): Promise<void> {
  try {
    const normalized: NormalizedListing | null = normalizeRetailerCatalogItem(item, price, {
      marketplaceSlug: candidate.marketplaceSlug,
      merchantName: candidate.marketplaceName,
    });

    if (!normalized) {
      return;
    }

    const validated = validateListing(normalized);

    if (!validated.ok) {
      return;
    }

    const merchantId = await resolveMerchantId({
      marketplaceId: candidate.marketplaceId,
      externalMerchantId: candidate.marketplaceSlug,
      name: candidate.marketplaceName,
    });

    const persisted = await persistListing(validated.value, {
      marketplaceId: candidate.marketplaceId,
      merchantId,
      categoryId: null,
    });

    if (await shouldRecordPriceHistorySnapshot(persisted.listingId, persisted.priceChanged)) {
      await insertPriceHistory(persisted.listingId, validated.value.currentPrice, validated.value.originalPrice);
    }
  } catch (error) {
    console.error("[deals] failed to refresh a website listing's price during verification:", error);
  }
}

async function promoteWithSocial(dealId: string): Promise<boolean> {
  const promoted = await promoteVerifiedCandidateToActive(dealId);

  if (!promoted) {
    return false;
  }

  try {
    await autoQueueSocialCandidatesForActivatedDeals([
      {
        dealId: promoted.dealId,
        score: promoted.score,
        discountPercent: promoted.discountPercent,
        savingsAmount: promoted.savingsAmount,
        currentPrice: promoted.currentPrice,
        referencePrice: promoted.referencePrice,
      },
    ]);
  } catch (error) {
    console.error("[deals] automatic social queueing threw unexpectedly after verification:", error);
  }

  return true;
}

export async function verifyWebsiteDealCandidate(
  dealId: string,
  options: VerifyWebsiteDealCandidateOptions = {}
): Promise<VerifyWebsiteDealCandidateResult> {
  const judge = options.judge ?? createDeepSeekDealJudge();
  const candidate = await loadWebsiteCandidateForVerification(dealId);

  if (!candidate) {
    return { status: "not_eligible", reason: "not_found" };
  }

  const eligibilityFailure = checkEligibility(candidate);

  if (eligibilityFailure) {
    return { status: "not_eligible", reason: eligibilityFailure };
  }

  const readiness = checkWebCrawlSourceReadiness(candidate.sourceType, candidate.sourceConfiguration);

  if (!readiness.ready) {
    return { status: "not_eligible", reason: "source_misconfigured" };
  }

  // Evidence-semantics follow-up: which evidence path originally qualified
  // this candidate (createVerifiedWebsiteDealCandidate()'s own
  // input.evidenceType, patched into `deals.reason` at creation time) —
  // decides which reference basis fresh re-verification below compares
  // against. Missing (older/legacy candidates created before this field
  // existed) defensively falls through to the pre-existing OBSERVED_DROP-
  // style behavior (stored `deals.reference_price`), never a behavior
  // change for those.
  const evidenceType = readOptionalString(candidate.dealReason, "evidenceType") as DealJudgeEvidenceType | undefined;

  const facts: VerificationFacts = {
    ...EMPTY_FACTS,
    previousObservedPrice: candidate.previousObservedPrice,
    candidatePrice: candidate.dealCurrentPrice,
  };

  const fetchResult = await refetchProductPage(candidate.listingProductUrl, readiness.configuration.hostname);

  if (!fetchResult.ok) {
    return {
      status: "ok",
      result: { outcome: "inconclusive", reason: `Re-fetch failed: ${fetchResult.reason}`, facts, promoted: false },
    };
  }

  const extraction = extractProductFromHtml(fetchResult.text, candidate.listingProductUrl, {
    hostname: readiness.configuration.hostname,
    externalMerchantId: candidate.marketplaceSlug,
  });

  facts.productConfirmed = extraction.confirmation.confirmedProduct;

  if (!extraction.confirmation.confirmedProduct) {
    return {
      status: "ok",
      result: { outcome: "inconclusive", reason: "Product could not be re-confirmed on the page", facts, promoted: false },
    };
  }

  facts.identityMatched = extraction.item.externalProductId === candidate.listingExternalProductId;

  if (!facts.identityMatched) {
    return {
      status: "ok",
      result: { outcome: "failed", reason: "Product identity mismatch", facts, promoted: false },
    };
  }

  if (!extraction.price.priceObservable || extraction.price.currentPrice === null) {
    return {
      status: "ok",
      result: { outcome: "inconclusive", reason: "Current price is not observable on the page", facts, promoted: false },
    };
  }

  facts.refetchedPrice = extraction.price.currentPrice;

  if (extraction.price.currency !== candidate.listingCurrency) {
    return {
      status: "ok",
      result: { outcome: "failed", reason: "Currency mismatch between the re-fetch and the stored listing", facts, promoted: false },
    };
  }

  // -----------------------------------------------------------------------
  // Evidence-aware qualification reference (second-stage "Price recovered"
  // false-expiry follow-up — MOST IMPORTANT: the candidate verification
  // stage must use the SAME evidence semantics as the initial DealVerifier).
  // -----------------------------------------------------------------------
  let qualificationReferencePrice: number;

  if (evidenceType === "RETAILER_REFERENCE") {
    // Section 1's own business rule: re-verification asks "does the
    // retailer STILL present currentPrice below a higher reference/list
    // price?" — using a FRESH reference reading from THIS SAME re-fetch
    // (extraction.price.referencePrice), never Cheapskit's own price
    // history (which may show no drop at all — exactly why deal-filter.ts's
    // Path A did not qualify this candidate in the first place) and never
    // the stale reference stored at creation time either, since the
    // retailer's own displayed reference price can genuinely change between
    // candidate creation and this later re-check.
    if (extraction.price.referencePrice === null) {
      // Section 9: fresh extraction cannot establish a credible reference
      // price right now — this is NOT the same as "the discount recovered"
      // (that requires a fresh reference to compare against at all), so
      // this resolves the same safe way every other missing-evidence case
      // in this function does: inconclusive, nothing written, eligible for
      // a retry on a later tick.
      return {
        status: "ok",
        result: {
          outcome: "inconclusive",
          reason: "Retailer reference/list price is no longer observable on the page — cannot confirm whether the discount still holds",
          facts,
          promoted: false,
        },
      };
    }

    qualificationReferencePrice = extraction.price.referencePrice;
  } else {
    // OBSERVED_DROP (or evidenceType missing — legacy/defensive fallback,
    // preserving the exact pre-existing behavior for those): Cheapskit's OWN
    // previously observed price remains the correct, UNCHANGED reference
    // basis — a retailer-side reference reading is never substituted in.
    if (candidate.previousObservedPrice === null) {
      // Defensive: a candidate should never exist without a stored reference
      // price (see source-policy.ts/website-candidate.ts), but this function
      // never assumes that invariant holds without checking.
      return {
        status: "ok",
        result: { outcome: "inconclusive", reason: "No reference price on record for this listing", facts, promoted: false },
      };
    }

    qualificationReferencePrice = candidate.previousObservedPrice;
  }

  // Reflects the reference basis THIS decision actually used, not
  // necessarily the same number the deal was originally created with (a
  // RETAILER_REFERENCE candidate's fresh reference can legitimately move).
  facts.previousObservedPrice = qualificationReferencePrice;

  const refetchedPrice = extraction.price.currentPrice;

  // Part 9: "fresh fetch -> same identity -> fresh hard facts ->
  // deterministic qualification again" — now evidence-type aware (see
  // qualificationReferencePrice above) rather than always assuming
  // Cheapskit's own price history is the correct comparison basis.
  const assessment = assessDeal({
    currentPrice: refetchedPrice,
    previousPrice: qualificationReferencePrice,
    rating: candidate.rating,
    reviewCount: candidate.reviewCount,
  });

  if (!assessment.qualifies) {
    await expireDeal(toExistingDealRow(candidate)).catch((error) => {
      console.error("[deals] failed to expire a website candidate after price recovery:", error);
    });

    const expiredReason =
      evidenceType === "RETAILER_REFERENCE"
        ? "Price recovered — the retailer's reference/list-price discount no longer holds"
        : "Price recovered — no longer qualifies";

    return {
      status: "ok",
      result: { outcome: "expired", reason: expiredReason, facts, promoted: false },
    };
  }

  if (refetchedPrice !== candidate.dealCurrentPrice) {
    await refreshListingPriceObservation(candidate, extraction.item, extraction.price);
  }

  const judgeInput: DealJudgeInput = {
    product: {
      externalProductId: candidate.listingExternalProductId,
      title: candidate.listingTitle,
      productUrl: candidate.listingProductUrl,
      brand: null,
    },
    currentPrice: refetchedPrice,
    referencePrice: qualificationReferencePrice,
    discountPercent: assessment.discountPercent,
    savingsAmount: assessment.savingsAmount,
    // Cheapskit's OWN previously observed price (Part 5's own
    // "DealJudge input" requirement) — distinct from referencePrice above
    // for a RETAILER_REFERENCE candidate: recovered from `deals.reason`,
    // the same fact createVerifiedWebsiteDealCandidate() patched in at
    // creation time, never re-derived from qualificationReferencePrice.
    previousObservedPrice: readOptionalNumber(candidate.dealReason, "previousObservedPrice"),
    availability: extraction.item.availability,
    retailer: { sourceId: candidate.sourceId, marketplaceSlug: candidate.marketplaceSlug, name: candidate.marketplaceName },
    provenance: { watchPageUrl: candidate.listingProductUrl },
    affiliateAvailable: candidate.affiliateAvailable,
    evidenceType,
    eventType: readOptionalString(candidate.dealReason, "eventType") as DealJudgeInput["eventType"],
  };

  const verdict = await judge.evaluate(judgeInput);

  facts.judgeVerdict = verdict.verdict;
  facts.judgeScore = verdict.score;

  // Sync the deal's own stored numbers to THIS fresh observation regardless
  // of verdict — never touches status/reason (see refreshDealFacts's own
  // doc for why each write stays single-purpose).
  await refreshDealFacts(candidate.dealId, {
    currentPrice: refetchedPrice,
    referencePrice: qualificationReferencePrice,
    savingsAmount: assessment.savingsAmount,
    discountPercent: assessment.discountPercent,
    score: verdict.score,
  });

  const nowIso = new Date().toISOString();
  const aiJudgePatch = {
    aiJudge: { verdict: verdict.verdict, score: verdict.score, reason: verdict.reason, judgedAt: nowIso },
  };

  if (verdict.verdict === "IGNORE") {
    await rejectDealAsNotWorthPublishing(toExistingDealRow(candidate), aiJudgePatch);

    return {
      status: "ok",
      result: { outcome: "rejected", reason: `AI judged not worth publishing: ${verdict.reason}`, facts, promoted: false },
    };
  }

  const minScore = getAiDealJudgeMinScore();

  if (verdict.verdict === "STRONG_DEAL" && verdict.score >= minScore) {
    const promoted = await promoteWithSocial(candidate.dealId);

    await patchDealReason(candidate.dealId, aiJudgePatch);

    return {
      status: "ok",
      result: {
        outcome: promoted ? "activated" : "watch",
        reason: promoted
          ? `AI judged STRONG_DEAL (score ${verdict.score}) — activated`
          : "AI judged STRONG_DEAL, but the candidate had already changed — nothing was activated",
        facts,
        promoted,
      },
    };
  }

  await patchDealReason(candidate.dealId, aiJudgePatch);

  return {
    status: "ok",
    result: {
      outcome: "watch",
      reason:
        verdict.verdict === "STRONG_DEAL"
          ? `AI judged STRONG_DEAL (score ${verdict.score}) but below the activation threshold — retained for later re-judging`
          : `AI judged WATCH: ${verdict.reason}`,
      facts,
      promoted: false,
    },
  };
}
