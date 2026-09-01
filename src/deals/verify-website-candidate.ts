/**
 * Website deal candidate verification — Phase 6, MVP: human-triggered only
 * (task item 11 — no auto-verification, no scheduling, no auto-retry, no
 * auto-activation).
 *
 * A thin layer AROUND the existing deal engine, never a redesign of it
 * (task item 1):
 *   - score.ts, discount/savings thresholds, and findPreviousDistinctPrice
 *     are untouched and imported as-is — assessDeal() is called exactly the
 *     same way evaluateDeals() already calls it.
 *   - The fetch/extraction stack is the SAME one collector.ts uses
 *     (safeFetchText + extractProductFromHtml) — no second scraper, no
 *     browser automation, no anti-bot bypass.
 *   - Promotion writes through repository.ts's own conditional update
 *     (promoteVerifiedCandidateToActive), then hands the result to the SAME
 *     autoQueueSocialCandidatesForActivatedDeals() evaluateDeals() already
 *     uses — the social pipeline is never touched or duplicated.
 *
 * verifyWebsiteDealCandidate(dealId) flow:
 *
 *   load candidate (fresh) -> eligibility check -> re-fetch productUrl ->
 *   extract -> identity/confirmation/price checks -> compare against the
 *   candidate's own recorded price and Cheapskit's observed previous price
 *   (never the retailer's referencePrice/RRP) -> one of:
 *
 *     verified      -> promoteVerifiedCandidateToActive() -> social queue
 *     failed         -> price recovered/no-longer-qualifies: expireDeal()
 *                        (existing lifecycle, unmodified)
 *                    -> price moved to a DIFFERENT still-qualifying value:
 *                        persist through the existing ingestion path
 *                        (persistListing/insertPriceHistory), then let
 *                        evaluateDeals() produce the correct current
 *                        candidate state — never blindly activates the old
 *                        (now stale) candidate price
 *                    -> identity mismatch / currency mismatch: reported,
 *                        nothing else touched
 *     inconclusive  -> fetch/extraction/price-availability problem; NOTHING
 *                        is written — no promotion, no expiry, no ingestion.
 *                        An admin may retry later.
 *
 * No new table, no new deal-verification columns. The verification result
 * is ephemeral — returned directly to the admin action, never persisted
 * (task item 13's explicit MVP preference).
 */

import "server-only";

import {
  insertPriceHistory,
  persistListing,
  resolveMerchantId,
  validateListing,
  type NormalizedListing,
} from "@/ingestion";
import { checkWebCrawlSourceReadiness } from "@/ingestion/adapters/web-crawl/configuration";
import { DEFAULT_DISCOVERY_LIMITS } from "@/ingestion/adapters/web-crawl/discovery/config";
import { safeFetchText, type FetchBudget } from "@/ingestion/adapters/web-crawl/discovery/fetch";
import { extractProductFromHtml } from "@/ingestion/adapters/web-crawl/extract";
import { normalizeRetailerCatalogItem } from "@/ingestion/adapters/web-crawl/normalize";
import type { PriceObservation, RetailerCatalogItem } from "@/ingestion/adapters/web-crawl/types";
import { autoQueueSocialCandidatesForActivatedDeals } from "@/social/automation/queue-service";
import { evaluateDeals } from "./evaluate";
import {
  expireDeal,
  loadWebsiteCandidateForVerification,
  promoteVerifiedCandidateToActive,
  type WebsiteCandidateForVerification,
} from "./repository";
import { assessDeal } from "./score";

const WEB_CRAWL_SOURCE_TYPE_LITERAL = "web-crawl";

export type VerificationEligibilityFailureReason =
  | "not_found"
  | "not_candidate"
  | "not_automated"
  | "not_website_source"
  | "listing_inactive"
  | "source_inactive"
  | "source_misconfigured";

export type VerificationOutcome = "verified" | "failed" | "inconclusive";

/** Concise, admin-safe facts — every field the admin UI needs (task item 10), never a raw error message or HTML. */
export interface VerificationFacts {
  previousObservedPrice: number | null;
  candidatePrice: number;
  refetchedPrice: number | null;
  productConfirmed: boolean | null;
  identityMatched: boolean | null;
}

export interface VerificationResult {
  outcome: VerificationOutcome;
  /** Short, human-safe explanation — e.g. "price recovered", "price changed, candidate refreshed", "fetch failed", "product identity mismatch". */
  reason: string;
  facts: VerificationFacts;
  /** True only when outcome === "verified" AND the conditional promotion write actually succeeded. */
  promoted: boolean;
}

export type VerifyWebsiteDealCandidateResult =
  | { status: "ok"; result: VerificationResult }
  | { status: "not_eligible"; reason: VerificationEligibilityFailureReason };

const EMPTY_FACTS: VerificationFacts = {
  previousObservedPrice: null,
  candidatePrice: 0,
  refetchedPrice: null,
  productConfirmed: null,
  identityMatched: null,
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
  const budget: FetchBudget = { remaining: 1 };

  return safeFetchText({
    url: productUrl,
    scopeHostname: hostname,
    acceptedContentTypes: ["text/html", "application/xhtml+xml"],
    budget,
    timeoutMs: DEFAULT_DISCOVERY_LIMITS.requestTimeoutMs,
    maxRedirects: DEFAULT_DISCOVERY_LIMITS.maxRedirects,
    maxResponseBytes: DEFAULT_DISCOVERY_LIMITS.maxResponseBytes,
  });
}

/**
 * "Price moved to a different, still-qualifying value" — reuses the exact
 * ingestion persistence path (never a second write path) to record the new
 * observation, then defers the resulting candidate STATE entirely to
 * evaluateDeals() (unmodified) rather than computing it here. Best-effort:
 * a failure here still reports "failed" (price changed) to the admin —
 * the OLD stale candidate is never activated either way, so a persistence
 * hiccup degrades to "try Collect Products later", never to a wrong deal.
 */
async function refreshFromNewerPrice(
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

    if (persisted.priceChanged) {
      await insertPriceHistory(persisted.listingId, validated.value.currentPrice, validated.value.originalPrice);
    }

    // Reuses the whole-catalog evaluator as-is (task's own "let deal
    // evaluation produce the correct current candidate state") — an
    // admin-triggered, rare action, so re-evaluating every active listing
    // is an accepted, simple cost, not a hot path needing a narrower query.
    await evaluateDeals();
  } catch (error) {
    console.error("[deals] failed to refresh a website listing during verification:", error);
  }
}

export async function verifyWebsiteDealCandidate(dealId: string): Promise<VerifyWebsiteDealCandidateResult> {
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

  if (candidate.previousObservedPrice === null) {
    // Defensive: a candidate should never exist without a previously
    // observed price (see source-policy.ts/evaluate.ts), but this function
    // never assumes that invariant holds without checking.
    return {
      status: "ok",
      result: { outcome: "inconclusive", reason: "No previously observed price on record for this listing", facts, promoted: false },
    };
  }

  const refetchedPrice = extraction.price.currentPrice;
  const stillQualifies = assessDeal({
    currentPrice: refetchedPrice,
    previousPrice: candidate.previousObservedPrice,
    rating: candidate.rating,
    reviewCount: candidate.reviewCount,
  }).qualifies;

  if (refetchedPrice === candidate.dealCurrentPrice && stillQualifies) {
    const promoted = await promoteWithSocial(candidate.dealId);

    return {
      status: "ok",
      result: {
        outcome: "verified",
        reason: promoted ? "Price re-confirmed; deal activated" : "Price re-confirmed, but the candidate had already changed — nothing was activated",
        facts,
        promoted,
      },
    };
  }

  // The re-fetched price differs from what the candidate recorded (or no
  // longer qualifies). Either way, this SPECIFIC candidate is never
  // activated — see the module doc's A/B split.
  if (!stillQualifies) {
    await expireDeal({
      id: candidate.dealId,
      status: candidate.dealStatus,
      startsAt: candidate.dealStartsAt,
      managementSource: candidate.managementSource,
    }).catch((error) => {
      console.error("[deals] failed to expire a website candidate after price recovery:", error);
    });

    return {
      status: "ok",
      result: { outcome: "failed", reason: "Price recovered — no longer qualifies", facts, promoted: false },
    };
  }

  await refreshFromNewerPrice(candidate, extraction.item, extraction.price);

  return {
    status: "ok",
    result: { outcome: "failed", reason: "Price changed, candidate refreshed", facts, promoted: false },
  };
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
