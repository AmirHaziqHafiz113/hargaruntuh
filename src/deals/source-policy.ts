/**
 * Per-listing-source deal evaluation policy — Phase 5 ("Website Deal
 * Detection Only"), extended Step 1 ("AI-verified deal pipeline").
 *
 * Deliberately does NOT touch score.ts's pure scoring function — the score
 * and the qualification decision (does this even count as a real drop?)
 * are identical regardless of source. Only WHETHER evaluateDeals() manages
 * a listing's deal lifecycle AT ALL changes, and that is applied here, as
 * one small, explicit step, rather than a source check scattered inside
 * the scoring math or the repository layer.
 *
 * -----------------------------------------------------------------------------
 * Step 1 — web-crawl listings excluded from evaluateDeals() ENTIRELY
 * -----------------------------------------------------------------------------
 * Prior to Step 1, evaluateDeals() DID create/update/expire web-crawl deal
 * candidates (always downgraded to `candidate`, never `active`) purely
 * from Cheapskit's own price-history comparison (Path A) — but this path
 * had NO DealVerifier gate at all, and (per the Step 1 architecture audit)
 * was never actually reachable in production for a normally-onboarded
 * retailer anyway, since nothing in the automatic scheduler ever called
 * evaluateDeals() for the continuous watcher's own detections.
 *
 * Step 1 gives web-crawl deals their OWN dedicated, AI-gated pipeline
 * (src/deals/website-candidate.ts, called from the watcher directly) that
 * handles BOTH Path A (price-history drop) and Path B (cold-start
 * reference-price) evidence, always behind a real DealVerifier call.
 * `manageAutomatically: false` now makes evaluateDeals() skip a web-crawl
 * listing COMPLETELY — never creating, updating, OR expiring its deal —
 * so there is exactly ONE path that can ever create or change a web-crawl
 * `deals` row, never two competing ones (task's own explicit "do not
 * create parallel competing paths" instruction). Expiry/revalidation for
 * web-crawl deals is now the watcher's OWN periodic-recheck-driven
 * independent-verification job (src/deals/verify-website-candidate.ts),
 * not evaluateDeals()'s generic whole-catalog sweep.
 *
 * `allowAutomaticActivation` is now effectively moot for web-crawl sources
 * (evaluateDeals() never reaches them at all to check it) but is kept,
 * unchanged, for clarity/backward compatibility and in case a future
 * caller reads it directly.
 */

import type { DealStatus } from "./types";

export interface DealEvaluationPolicy {
  allowAutomaticActivation: boolean;
  /** Step 1: false means evaluateDeals() must skip this listing entirely — never create, update, or expire its deal. See this module's own doc for why. */
  manageAutomatically: boolean;
}

const TRUSTED_SOURCE_POLICY: DealEvaluationPolicy = { allowAutomaticActivation: true, manageAutomatically: true };
const WEB_CRAWL_SOURCE_POLICY: DealEvaluationPolicy = { allowAutomaticActivation: false, manageAutomatically: false };

/**
 * Marketplaces whose deals may ONLY be created/refreshed/expired by their own
 * source-specific verification pipeline, never by this generic price-history
 * sweep. Shopee: price history alone (and a seller's own "original price")
 * is not sufficient evidence — deals come from src/shopee/ (market benchmark
 * + AI judge), via the manual/extension flow (management_source "manual") or
 * the Apify flow (src/shopee/apify-verification.ts, "automated").
 *
 * Fully skipped (manageAutomatically: false), not merely downgraded to
 * candidate: the generic sweep would otherwise EXPIRE a verified deal on its
 * next run, because a market-verified deal need not have any matching
 * price_history drop.
 */
const SOURCE_VERIFIED_ONLY_POLICY: DealEvaluationPolicy = { allowAutomaticActivation: false, manageAutomatically: false };
const SOURCE_VERIFIED_MARKETPLACE_SLUGS: ReadonlySet<string> = new Set(["shopee"]);

/** `isWebCrawlSourced` is decided by the caller from loadWebCrawlMarketplaceIds() (repository.ts) — this function itself never touches the database. */
export function getDealEvaluationPolicy(isWebCrawlSourced: boolean, marketplaceSlug?: string | null): DealEvaluationPolicy {
  if (isWebCrawlSourced) {
    return WEB_CRAWL_SOURCE_POLICY;
  }

  if (marketplaceSlug && SOURCE_VERIFIED_MARKETPLACE_SLUGS.has(marketplaceSlug)) {
    return SOURCE_VERIFIED_ONLY_POLICY;
  }

  return TRUSTED_SOURCE_POLICY;
}

/**
 * Downgrades an already-computed qualifying status from `active` to
 * `candidate` when the policy does not allow automatic activation. A
 * non-qualifying (`null`) status is returned unchanged — this function
 * never turns a non-deal INTO a deal, only ever softens one that already
 * qualifies.
 *
 * Overloaded so a non-null input is provably narrowed back to a non-null
 * output — evaluate.ts's own call site always passes a non-null status
 * (assessDeal() only produces a status when it already qualifies) and
 * should never need a defensive null-check just to satisfy this helper.
 */
export function applyDealEvaluationPolicy(
  status: Extract<DealStatus, "active" | "candidate">,
  policy: DealEvaluationPolicy
): Extract<DealStatus, "active" | "candidate">;
export function applyDealEvaluationPolicy(
  status: Extract<DealStatus, "active" | "candidate"> | null,
  policy: DealEvaluationPolicy
): Extract<DealStatus, "active" | "candidate"> | null;
export function applyDealEvaluationPolicy(
  status: Extract<DealStatus, "active" | "candidate"> | null,
  policy: DealEvaluationPolicy
): Extract<DealStatus, "active" | "candidate"> | null {
  if (status === "active" && !policy.allowAutomaticActivation) {
    return "candidate";
  }

  return status;
}
