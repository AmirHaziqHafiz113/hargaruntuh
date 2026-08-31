/**
 * Per-listing-source deal evaluation policy — Phase 5 ("Website Deal
 * Detection Only").
 *
 * Web-crawl data is less authoritative than an official marketplace API: a
 * qualifying website price drop must always be recorded as `candidate`,
 * NEVER auto-activated, until Phase 6's verification gate exists. Every
 * other (trusted) source keeps exactly its current behavior.
 *
 * Deliberately does NOT touch score.ts's pure scoring function — the score
 * and the qualification decision (does this even count as a real drop?)
 * are identical regardless of source. Only whether an already-qualifying
 * result is allowed to become `active` changes, and that is applied here,
 * as one small, explicit step, rather than a source check scattered inside
 * the scoring math or the repository layer.
 */

import type { DealStatus } from "./types";

export interface DealEvaluationPolicy {
  allowAutomaticActivation: boolean;
}

const TRUSTED_SOURCE_POLICY: DealEvaluationPolicy = { allowAutomaticActivation: true };
const WEB_CRAWL_SOURCE_POLICY: DealEvaluationPolicy = { allowAutomaticActivation: false };

/** `isWebCrawlSourced` is decided by the caller from loadWebCrawlMarketplaceIds() (repository.ts) — this function itself never touches the database. */
export function getDealEvaluationPolicy(isWebCrawlSourced: boolean): DealEvaluationPolicy {
  return isWebCrawlSourced ? WEB_CRAWL_SOURCE_POLICY : TRUSTED_SOURCE_POLICY;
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
