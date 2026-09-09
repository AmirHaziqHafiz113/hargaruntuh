/**
 * Social Publishing Queue — pure product-uniqueness selection logic.
 *
 * The one hard rule this whole feature exists to enforce: EVERY generated
 * social queue item must use a DIFFERENT canonical `products.id`. Unique by
 * `products.id` specifically — never by listing id, deal id, Shopee item
 * id, title, or affiliate URL, since one product can legitimately have
 * multiple listings/deals (see this module's own tests for the exact
 * "Product A / Listing 1, Product A / Listing 2, Product B / Listing 1 ->
 * 2 eligible posts, not 3" example).
 *
 * No database here — src/social/queue-generation.ts loads the eligible
 * deal candidates and the set of already-blocked product ids, and hands
 * them to this pure function. Ranking is reused verbatim from
 * src/social/automation/scheduling-policy.ts's `rankQueueCandidates`
 * (score desc, then savings desc, then dealId asc) rather than inventing a
 * second ordering — this module only adds the product-uniqueness
 * constraint on top of that existing, already-tested order.
 */

import { rankQueueCandidates, type QueueCandidateInput } from "./automation/scheduling-policy";

export interface ProductQueueCandidate extends QueueCandidateInput {
  productId: string;
  /** The deal's current price — needed by src/social/sale-event.ts's eligibility check (the "materially cheaper" repost rule), not used by this module's own ranking/selection logic. */
  currentPrice: number;
}

export interface ProductQueueSelectionResult {
  /** One entry per DISTINCT productId, in priority order — never two entries sharing a productId. */
  selected: ProductQueueCandidate[];
  /**
   * How many otherwise-eligible candidates were skipped purely because
   * their product was already selected (either earlier in this same call,
   * or already blocked by existing social history) — never because the
   * requested count was reached with room to spare. Distinguishes "6
   * created, 4 skipped because no additional unique products were
   * eligible" (task section 10) from "we simply didn't need more."
   */
  skippedForDuplicateProduct: number;
}

/**
 * Selects up to `requestedCount` candidates, at most ONE per distinct
 * `productId`, highest-priority first (rankQueueCandidates' own order).
 * `alreadyBlockedProductIds` is every product that already has a
 * non-terminal-or-published social post (see
 * src/social/queue-generation.ts's own doc for exactly which statuses
 * block) — those products are skipped even on their very first candidate.
 * Never repeats a product just to reach `requestedCount` (task section 10's
 * explicit instruction) — if fewer than `requestedCount` distinct eligible
 * products exist, `selected` is simply shorter.
 */
export function selectDealsForUniqueProductSocialQueue(
  candidates: readonly ProductQueueCandidate[],
  alreadyBlockedProductIds: ReadonlySet<string>,
  requestedCount: number
): ProductQueueSelectionResult {
  if (requestedCount <= 0) {
    return { selected: [], skippedForDuplicateProduct: 0 };
  }

  const ranked = rankQueueCandidates(candidates) as ProductQueueCandidate[];
  const claimedProductIds = new Set<string>();
  const selected: ProductQueueCandidate[] = [];
  let skippedForDuplicateProduct = 0;

  for (const candidate of ranked) {
    if (selected.length >= requestedCount) {
      break;
    }

    if (alreadyBlockedProductIds.has(candidate.productId) || claimedProductIds.has(candidate.productId)) {
      skippedForDuplicateProduct += 1;
      continue;
    }

    claimedProductIds.add(candidate.productId);
    selected.push(candidate);
  }

  return { selected, skippedForDuplicateProduct };
}
