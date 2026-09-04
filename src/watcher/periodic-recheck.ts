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

import type { AiVerificationState } from "@/deals/ai-verification-state";

import { MAX_DEAL_PRODUCT_RECHECKS_PER_TICK } from "./config";

export interface DealHubProductRecheckCandidate {
  url: string;
  /** Last known card-local discount% for this product (watch_last_discount_percent) — a tiebreak signal (see this module's own doc). Null sorts as if it were the lowest possible discount, never treated as "urgent". */
  discountPercent: number | null;
  /** True when this product currently has a 'candidate' or 'active' deals row — the TOP safety priority (see this module's own doc — never itself deal truth, never read/written by anything other than periodic-recheck-repository.ts's own read-only lookup). */
  hasPriorityDealStatus: boolean;
  /** Cheapskit's own last observed timestamp for this listing (listings.last_seen_at), ISO string — a tiebreak signal. Null (never ingested at all) sorts as the OLDEST possible observation, so a genuinely never-seen product is always at least as due for a recheck as a stale one. */
  lastObservedAt: string | null;
  /**
   * Scheduled-capacity prioritization follow-up ("do not spend the one
   * useful expensive-evaluation slot in a busy tick on a product already
   * known to be inside a long AI retry cooldown") — the SAME
   * `listings.ai_verification` state createVerifiedWebsiteDealCandidate()
   * itself reads, loaded here PURELY for scheduling priority, never to
   * decide/skip a DealVerifier call itself (that decision stays exactly
   * where it already is — evaluateAiVerifierEligibility(), called AFTER a
   * real fetch recomputes the fingerprint). Null means never verified (or
   * the column still holds its '{}' default) — see periodic-recheck-
   * repository.ts's own loadListingFacts() for where this is read, reusing
   * its EXISTING per-target bulk `listings` query rather than adding one.
   */
  aiVerification: AiVerificationState | null;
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
 * Scarce-capacity refinement follow-up: PRE-FETCH classification of a
 * product's persisted AI state into one of 4 values, mirroring (without
 * re-implementing) the exact real states evaluateAiVerifierEligibility()
 * itself distinguishes (src/deals/ai-verification-state.ts) — the real
 * fingerprint, and therefore a `fingerprint_changed` bypass, is only
 * knowable AFTER a real detail fetch, so this is deliberately an
 * APPROXIMATE, persisted-state-only signal used purely for scheduling, both
 * for periodic ranking (schedulingRank() below) and for the pre-detail
 * headroom check (isKnownFutureCooldown(), also below, used directly by
 * process-watch-target.ts):
 *
 *   2. never verified at all (`aiVerification === null`) — cold start, the
 *      single most likely candidate to produce a fresh, useful AI call.
 *   3. a cooldown-style verdict (UNCERTAIN/INVALID/AI_UNAVAILABLE) whose
 *      OWN persisted nextEligibleAt has already passed — retry is due now.
 *   4. VERIFIED with nextEligibleAt === null — not blocked by any TIMER,
 *      but also unlikely to produce new work unless the fingerprint has
 *      actually changed since, which is not knowable before fetching.
 *   5. a cooldown-style verdict whose nextEligibleAt is still in the
 *      future — a KNOWN, currently-active retry cooldown.
 */
function aiSchedulingTier(now: Date, aiVerification: AiVerificationState | null): 2 | 3 | 4 | 5 {
  // Defensive `== null` (never just `=== null`): this is a ranking
  // priority, never a correctness gate, so a caller passing `undefined` by
  // mistake degrades to "never verified" rather than throwing and losing
  // the WHOLE watch-page check.
  if (aiVerification == null) {
    return 2;
  }

  if (aiVerification.nextEligibleAt === null) {
    return 4;
  }

  const eligibleAtMillis = Date.parse(aiVerification.nextEligibleAt);

  if (!Number.isFinite(eligibleAtMillis) || now.getTime() >= eligibleAtMillis) {
    return 3;
  }

  return 5;
}

/**
 * Scarce-capacity refinement follow-up ("do not spend the useful
 * detail+expensive-evaluation headroom on a product already known to be
 * inside a long AI retry cooldown"): true exactly when aiSchedulingTier()
 * is 5 — a KNOWN, currently-active cooldown — regardless of
 * hasPriorityDealStatus. process-watch-target.ts uses this to decide which
 * of the two pre-detail headroom checks applies to one specific candidate:
 * a candidate this returns true for only needs PRODUCT_DETAIL_FETCH_RESERVATION
 * headroom (its own detail fetch is still useful factual work — the price
 * could have moved — but identical evidence will simply be retry_deferred
 * again, so reserving room for a DealVerifier call it is not expected to
 * need would waste scarce capacity); every OTHER candidate (never verified,
 * retry-due, VERIFIED-unblocked, or a delta/new signal with no tracked
 * state at all) needs the full PRODUCT_DETAIL_FETCH_RESERVATION +
 * WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST headroom, since it could
 * plausibly reach a real DealVerifier call this same tick.
 */
export function isKnownFutureCooldown(now: Date, aiVerification: AiVerificationState | null): boolean {
  return aiSchedulingTier(now, aiVerification) === 5;
}

/**
 * Combines the truth-refresh safety signal (hasPriorityDealStatus) with the
 * AI-scheduling tier into ONE overall rank, 1 (tried first) through 6
 * (tried last) — the refinement this follow-up makes: "active/candidate is
 * absolute priority" was too coarse once that SAME product is also known to
 * be inside a long Verifier cooldown; it must no longer monopolize the
 * scarce first slot every tick merely for being active/candidate.
 *
 *   1. active/candidate AND currently AI-unblocked (tier 2, 3, or 4)
 *   2. ordinary, never verified (tier 2)
 *   3. ordinary, retry due now (tier 3)
 *   4. ordinary, VERIFIED-unblocked (tier 4)
 *   5. active/candidate WITH a known future cooldown (tier 5) — truth
 *      refresh remains important and is NEVER removed, just no longer
 *      ahead of every currently-actionable ordinary product.
 *   6. ordinary product WITH a known future cooldown (tier 5) — last
 *      resort, never permanently excluded (see this module's own rotation
 *      doc below).
 */
function schedulingRank(hasPriorityDealStatus: boolean, tier: 2 | 3 | 4 | 5): 1 | 2 | 3 | 4 | 5 | 6 {
  if (tier === 5) {
    return hasPriorityDealStatus ? 5 : 6;
  }

  return hasPriorityDealStatus ? 1 : tier;
}

/**
 * Deterministic priority sort + bound — the SAME ordering, every call, for
 * the same input (task's own "rotate deterministically" requirement):
 *
 *   1-6. schedulingRank() above — truth-refresh safety and AI-scheduling
 *      tier combined, so the scarce detail/expensive-evaluation capacity a
 *      busy tick affords goes first to whichever product can actually
 *      reach DealVerifier this tick, active/candidate or not.
 *   7. largest discountPercent first — a tiebreak WITHIN a rank, never
 *      allowed to override it (a big card-local discount on a KNOWN-
 *      cooldown product must not jump it ahead of a never-verified one).
 *   8. OLDEST (or never) price observation first — a further tiebreak.
 *   9. url, alphabetically — a final, arbitrary-input-order-independent
 *      tiebreak, never left to object/array iteration order.
 *
 * Priority 8 ALONE already guarantees full rotation over time within a
 * rank, with no separate "last rechecked" bookkeeping needed: once a
 * product is rechecked, its own last-observed timestamp becomes the
 * FRESHEST in the whole pool, so it naturally sorts to the back of its own
 * rank until every other same-rank product has had its own turn. A
 * cooldown product (rank 5 or 6) is never permanently excluded either — it
 * is simply tried LAST, still selected whenever capacity remains after
 * every higher rank is exhausted, so its own factual price still
 * eventually refreshes.
 */
export function selectPeriodicRecheckCandidates(
  candidates: DealHubProductRecheckCandidate[],
  limit: number = MAX_DEAL_PRODUCT_RECHECKS_PER_TICK,
  now: Date = new Date()
): DealHubProductRecheckCandidate[] {
  if (limit <= 0) {
    return [];
  }

  const sorted = [...candidates].sort((a, b) => {
    const rankDelta =
      schedulingRank(a.hasPriorityDealStatus, aiSchedulingTier(now, a.aiVerification)) -
      schedulingRank(b.hasPriorityDealStatus, aiSchedulingTier(now, b.aiVerification));

    if (rankDelta !== 0) {
      return rankDelta;
    }

    const discountDelta = (b.discountPercent ?? -1) - (a.discountPercent ?? -1);

    if (discountDelta !== 0) {
      return discountDelta;
    }

    const observedDelta = observedAtMillis(a.lastObservedAt) - observedAtMillis(b.lastObservedAt);

    if (observedDelta !== 0) {
      return observedDelta;
    }

    return a.url.localeCompare(b.url);
  });

  return sorted.slice(0, limit);
}
