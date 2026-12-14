/**
 * Deal evaluation.
 *
 * Walks every active listing, reads its own price history, and decides whether
 * the most recent price move is a genuine drop worth surfacing.
 *
 * Detection is based on Cheapskit's OWN observations. `listings.original_price`
 * is never consulted here: a marketplace's "was" price is a claim, not evidence,
 * and may later serve as supporting context but not as the reference price.
 * This already applies identically to every TRUSTED source this function
 * still manages.
 *
 * Step 1: a web-crawl-sourced listing is now skipped ENTIRELY by this pass
 * (source-policy.ts's DealEvaluationPolicy.manageAutomatically === false) —
 * its whole deal lifecycle (candidate creation via either an observed
 * price drop OR a verified retailer reference price, independent second
 * verification, DeepSeek-judged activation, expiry) belongs exclusively to
 * the dedicated AI-gated pipeline (src/deals/website-candidate.ts,
 * src/deals/verify-website-candidate.ts), never this generic sweep — see
 * source-policy.ts's own doc for why. Every trusted (non-web-crawl)
 * source's behavior here is completely unchanged.
 *
 * Server-only: reaches the database through repository.ts.
 */

import "server-only";

import { autoQueueSocialCandidatesForActivatedDeals, type ActivatedDealForAutoSocial } from "@/social/automation/queue-service";

import {
  expireDeal,
  findExistingDeal,
  loadActiveListings,
  loadRecentPriceHistory,
  loadWebCrawlMarketplaceIds,
  upsertQualifyingDeal,
} from "./repository";
import { assessDeal, findPreviousDistinctPrice } from "./score";
import { applyDealEvaluationPolicy, getDealEvaluationPolicy, type DealEvaluationPolicy } from "./source-policy";
import type {
  DealEvaluationIssue,
  DealEvaluationResult,
  ListingForEvaluation,
} from "./types";

function toMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return typeof error === "string" ? error : "Unknown error";
}

interface Tally {
  qualifying: number;
  activated: number;
  candidates: number;
  expired: number;
  unchanged: number;
}

/**
 * Evaluates one listing. Throws on database failure so the caller can record it
 * against this listing and carry on with the rest of the batch.
 *
 * `activatedDeals` collects one entry per listing THIS call transitions to
 * (or keeps at) `active` — evaluateDeals() hands the full batch to
 * autoQueueSocialCandidatesForActivatedDeals() once, after the loop, using
 * facts already computed here (score/discountPercent/savingsAmount/prices)
 * rather than a second query. See that function's own doc for why this is
 * the clean integration point (task section 3): it runs only after
 * upsertQualifyingDeal() has actually succeeded, so a deal that failed to
 * write is never queued for social either.
 *
 * `policy` (source-policy.ts) is applied to the ALREADY-qualifying status
 * below, downgrading `active` to `candidate` for a web-crawl-sourced
 * listing. Because that downgrade happens BEFORE the `status === "active"`
 * check that feeds `activatedDeals`, a website candidate can never reach
 * `activatedDeals` and therefore can never generate an automatic social
 * candidate either (task section 7) — no separate check needed there.
 */
async function evaluateListing(
  listing: ListingForEvaluation,
  policy: DealEvaluationPolicy,
  tally: Tally,
  activatedDeals: ActivatedDealForAutoSocial[]
): Promise<void> {
  // Source policy is checked BEFORE any database work: a listing the generic
  // sweep never manages (web-crawl, shopee — see source-policy.ts) needs no
  // deal lookup and no price-history read at all. Previously findExistingDeal
  // ran for EVERY active listing first — one Supabase request per skipped
  // listing, ~300 per run. The outcome for those listings is unchanged
  // ("unchanged"); only the wasted requests are removed. Manual-deal
  // protection below still applies to every listing that IS managed here.
  // Step 1: a listing whose source policy disallows automatic management
  // (web-crawl) is skipped ENTIRELY — never created, updated, OR expired
  // here. Its whole deal lifecycle now belongs exclusively to the
  // dedicated AI-gated pipeline (src/deals/website-candidate.ts +
  // src/deals/verify-website-candidate.ts), never this generic sweep — see
  // source-policy.ts's own doc for why this prevents a second, non-AI-
  // gated path to the same `deals` rows.
  if (!policy.manageAutomatically) {
    tally.unchanged += 1;

    return;
  }

  const existing = await findExistingDeal(listing.listingId);

  // Manual takeover: an admin owns this deal. Automatic evaluation must never
  // update, expire, or otherwise alter it, and must not create a competing
  // automated deal for the same listing — the one-active-deal-per-listing
  // constraint isn't scoped to management_source, so a second active row here
  // would fail anyway. This listing is left exactly as it is.
  if (existing?.managementSource === "manual") {
    tally.unchanged += 1;

    return;
  }

  // TODO(scale): one price_history query per listing (N+1). Fine at fixture
  // volumes; batch this before production-scale ingestion.
  const observations = await loadRecentPriceHistory(listing.listingId);

  const previousPrice = findPreviousDistinctPrice(
    observations,
    listing.currentPrice
  );

  // Fewer than two distinct observations, or history that does not yet reflect
  // the listing's price: nothing can be concluded, so this is not a
  // price-history deal.
  const assessment =
    previousPrice === null
      ? null
      : assessDeal({
          currentPrice: listing.currentPrice,
          previousPrice,
          rating: listing.rating,
          reviewCount: listing.reviewCount,
        });

  if (previousPrice === null || assessment === null || !assessment.qualifies) {
    // No longer qualifying: retire an existing automated deal, otherwise
    // there is simply nothing to do. `existing` here is guaranteed to be
    // either null or automated — the manual case already returned above.
    if (existing) {
      await expireDeal(existing);
      tally.expired += 1;

      return;
    }

    tally.unchanged += 1;

    return;
  }

  const status = applyDealEvaluationPolicy(assessment.status ?? "candidate", policy);

  const dealId = await upsertQualifyingDeal(
    {
      listingId: listing.listingId,
      status,
      score: assessment.score,
      currentPrice: listing.currentPrice,
      referencePrice: previousPrice,
      savingsAmount: assessment.savingsAmount,
      discountPercent: assessment.discountPercent,
      reason: assessment.reason,
    },
    existing
  );

  tally.qualifying += 1;

  if (status === "active") {
    tally.activated += 1;
    activatedDeals.push({
      dealId,
      score: assessment.score,
      discountPercent: assessment.discountPercent,
      savingsAmount: assessment.savingsAmount,
      currentPrice: listing.currentPrice,
      referencePrice: previousPrice,
    });
  } else {
    tally.candidates += 1;
  }
}

/**
 * Runs one evaluation pass over every active listing.
 *
 * Never throws. A listing that fails is recorded in `errors` and the batch
 * continues, so one bad row cannot stop the rest.
 *
 * After the loop, hands every deal this pass activated to
 * autoQueueSocialCandidatesForActivatedDeals() (src/social/automation/queue-service.ts)
 * — best-effort, secondary automation. Wrapped in its own try/catch as
 * defense-in-depth on top of that function's own documented never-throw
 * contract (same "do not fully trust even a never-throws function"
 * convention this codebase applies elsewhere, e.g.
 * src/operations/imports/run-source.ts around runIngestion()): a failure
 * here can NEVER cause evaluateDeals() itself to report an error or skip
 * returning its real result (task's own "social candidate failure MUST NOT
 * make deal evaluation/import fail" requirement).
 */
export async function evaluateDeals(): Promise<DealEvaluationResult> {
  const errors: DealEvaluationIssue[] = [];
  const tally: Tally = {
    qualifying: 0,
    activated: 0,
    candidates: 0,
    expired: 0,
    unchanged: 0,
  };
  const activatedDeals: ActivatedDealForAutoSocial[] = [];

  let listings: ListingForEvaluation[];
  let webCrawlMarketplaceIds: Set<string>;

  try {
    [listings, webCrawlMarketplaceIds] = await Promise.all([loadActiveListings(), loadWebCrawlMarketplaceIds()]);
  } catch (error) {
    errors.push({
      listingId: null,
      code: "listing_load_failed",
      message: toMessage(error),
    });

    return {
      evaluated: 0,
      qualifying: 0,
      activated: 0,
      candidates: 0,
      expired: 0,
      unchanged: 0,
      errors,
    };
  }

  for (const listing of listings) {
    try {
      const policy = getDealEvaluationPolicy(webCrawlMarketplaceIds.has(listing.marketplaceId), listing.marketplaceSlug);

      await evaluateListing(listing, policy, tally, activatedDeals);
    } catch (error) {
      errors.push({
        listingId: listing.listingId,
        code: "evaluation_failed",
        message: toMessage(error),
      });
    }
  }

  if (activatedDeals.length > 0) {
    try {
      await autoQueueSocialCandidatesForActivatedDeals(activatedDeals);
    } catch (error) {
      console.error("[deals] automatic social queueing threw unexpectedly:", error);
    }
  }

  return {
    evaluated: listings.length,
    qualifying: tally.qualifying,
    activated: tally.activated,
    candidates: tally.candidates,
    expired: tally.expired,
    unchanged: tally.unchanged,
    errors,
  };
}
