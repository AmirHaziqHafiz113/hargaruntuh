/**
 * Bounded periodic recheck of a validated deal hub's OWN already-known
 * products (task: "discount-delta triggering for price-hidden deal hubs",
 * item 4) — the fallback for the one gap neither the v3 fingerprint nor
 * discount-delta detection can ever close: "same URL, same discountPercent,
 * but the absolute product price changed" is invisible to a hub that
 * exposes no parseable card-local price at all (Senheng's real cards).
 * Pure — no database, no network; periodic-recheck-repository.ts owns
 * assembling the candidate list this module ranks and bounds.
 *
 * This is explicitly NOT the old 50-page batch catalogue crawler: the
 * candidate pool this ranks is only ever products a validated deal hub
 * actually registered (via registerNewProductLinks — see
 * periodic-recheck-repository.ts's own doc), never a general product
 * catalogue. An ordinary catalogue product with no discovered_pages row
 * registered `discovered_from` a watch (sale) page structurally cannot
 * appear in the candidate list at all.
 */

import { MAX_DEAL_PRODUCT_RECHECKS_PER_TICK } from "./config";

export interface DealHubProductRecheckCandidate {
  url: string;
  /** Last known card-local discount% for this product (watch_last_discount_percent) — priority 1. Null sorts as if it were the lowest possible discount, never treated as "urgent". */
  discountPercent: number | null;
  /** True when this product currently has a 'candidate' or 'active' deals row — priority 2, a PRIORITY signal only (see this module's own doc — never itself deal truth, never read/written by anything other than periodic-recheck-repository.ts's own read-only lookup). */
  hasPriorityDealStatus: boolean;
  /** Cheapskit's own last observed timestamp for this listing (listings.last_seen_at), ISO string — priority 3. Null (never ingested at all) sorts as the OLDEST possible observation, so a genuinely never-seen product is always at least as due for a recheck as a stale one. */
  lastObservedAt: string | null;
}

// A finite (never Infinity) sentinel: `-Infinity - (-Infinity)` is NaN, which
// as a sort comparator return value silently breaks the fallback tiebreak
// below whenever TWO OR MORE candidates are both never-observed — a real,
// common case (any product not yet ingested at all).
const NEVER_OBSERVED_SENTINEL_MILLIS = Number.MIN_SAFE_INTEGER;

function observedAtMillis(iso: string | null): number {
  if (iso === null) {
    return NEVER_OBSERVED_SENTINEL_MILLIS;
  }

  const parsed = Date.parse(iso);

  return Number.isFinite(parsed) ? parsed : NEVER_OBSERVED_SENTINEL_MILLIS;
}

/**
 * Deterministic priority sort + bound — the SAME ordering, every call, for
 * the same input (task's own "rotate deterministically" requirement):
 *
 *   1. largest discountPercent first (task's own priority 1)
 *   2. an existing candidate/active deal before one without (priority 2)
 *   3. OLDEST (or never) price observation first (priority 3)
 *   4. url, alphabetically — a final, arbitrary-input-order-independent
 *      tiebreak, never left to object/array iteration order
 *
 * Priority 3 ALONE already guarantees full rotation over time, with no
 * separate "last rechecked" bookkeeping needed: once a product is
 * rechecked, its own last-observed timestamp becomes the FRESHEST in the
 * whole pool, so it naturally sorts to the very back of every future
 * selection until every other product has had its own turn.
 */
export function selectPeriodicRecheckCandidates(
  candidates: DealHubProductRecheckCandidate[],
  limit: number = MAX_DEAL_PRODUCT_RECHECKS_PER_TICK
): DealHubProductRecheckCandidate[] {
  if (limit <= 0) {
    return [];
  }

  const sorted = [...candidates].sort((a, b) => {
    const discountDelta = (b.discountPercent ?? -1) - (a.discountPercent ?? -1);

    if (discountDelta !== 0) {
      return discountDelta;
    }

    if (a.hasPriorityDealStatus !== b.hasPriorityDealStatus) {
      return a.hasPriorityDealStatus ? -1 : 1;
    }

    const observedDelta = observedAtMillis(a.lastObservedAt) - observedAtMillis(b.lastObservedAt);

    if (observedDelta !== 0) {
      return observedDelta;
    }

    return a.url.localeCompare(b.url);
  });

  return sorted.slice(0, limit);
}
