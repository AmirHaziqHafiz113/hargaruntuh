/**
 * Pure "has the deal's price state genuinely changed since the last social
 * candidate was generated" decision — the rule task section 4 asks for:
 * "prefer using price/deal state identity rather than time alone."
 *
 * -----------------------------------------------------------------------------
 * Why this exists — reactivation, in this codebase's actual deal model
 * -----------------------------------------------------------------------------
 * src/deals/repository.ts's findExistingDeal only ever matches
 * status IN ('active', 'candidate') — an EXPIRED deal is invisible to it.
 * So when a listing's price re-qualifies after a genuine expiry,
 * upsertQualifyingDeal INSERTS a brand-new `deals` row with a fresh id,
 * rather than reviving the old one. A social candidate is keyed by
 * (deal_id, platform) — a genuinely new deal.id therefore already gets its
 * own fresh candidate for free, no special-casing needed here.
 *
 * The case THIS module exists for is different: a deal that never expired
 * at all — still the SAME deal.id, still `active` — but whose price moved
 * again on a later evaluation pass (upsertQualifyingDeal UPDATEs the
 * existing row in place). src/social/candidate-decision.ts's
 * decideSocialCandidateAction only asks "does an ACTIVE candidate already
 * exist for this (deal, platform)" — it has no concept of whether the
 * FACTS that candidate was generated from are now stale. Comparing the
 * deal's LIVE current_price/reference_price against its most recent
 * candidate's stored snapshot (social_posts.source_current_price/
 * source_reference_price — migration 0016) is how
 * src/social/automation/queue-service.ts decides whether to pass
 * `forceRegenerate: true` into createSocialCandidatesForDeal() for that
 * one case — the existing content_version escape hatch, not a new
 * mechanism.
 */

export interface PriceState {
  currentPrice: number;
  referencePrice: number | null;
}

/**
 * True whenever there is no prior snapshot to compare against (nothing to
 * treat as "unchanged" against) OR the live state's current/reference price
 * differs from the snapshot's — false only when both numbers match exactly.
 * Deliberately never looks at time (no `now`, no `createdAt` parameter) —
 * this is price/deal-state identity only, per this task's own instruction.
 */
export function hasDealPriceStateChanged(live: PriceState, previousSnapshot: PriceState | null): boolean {
  if (previousSnapshot === null) {
    return true;
  }

  return live.currentPrice !== previousSnapshot.currentPrice || live.referencePrice !== previousSnapshot.referencePrice;
}
