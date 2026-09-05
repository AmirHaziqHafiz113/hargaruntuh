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
  /** True when this product currently has a 'candidate' or 'active' deals row — a real truth-refresh signal, but only a TIEBREAK within a tier (starvation-safe rotation follow-up: it no longer overrides tier/age ordering outright — see this module's own doc for the production starvation that caused). Never itself deal truth, never read/written by anything other than periodic-recheck-repository.ts's own read-only lookup. */
  hasPriorityDealStatus: boolean;
  /** Cheapskit's own last observed timestamp for THIS product page (discovered_pages.last_checked_at, stamped by markProductPageObserved() — see periodic-recheck-repository.ts's own top-of-file doc for why this replaced listings.last_seen_at), ISO string — a tiebreak signal. Null (never fetched at all) sorts as the OLDEST possible observation, so a genuinely never-seen product is always at least as due for a recheck as a stale one. */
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
 * APPROXIMATE, persisted-state-only signal used PURELY for periodic RANKING
 * (schedulingRank() below) — production-diagnosis follow-up (detail-
 * admission headroom): this signal must NEVER be used to decide how much
 * shared-budget headroom a detail fetch requires, since a pre-fetch
 * cooldown state cannot predict whether the fresh evidence will change the
 * fingerprint and immediately bypass that SAME cooldown — see process-
 * watch-target.ts's own doc for why EVERY periodic (and delta) detail fetch
 * now requires the SAME full headroom regardless of this classification.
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
 * Starvation-safe rotation follow-up (production PROVEN: a stable
 * active/candidate deal that keeps returning `skipped_unchanged` — same
 * fingerprint, already VERIFIED — stayed rank 1 FOREVER under the previous
 * `schedulingRank(hasPriorityDealStatus, tier)`, which gave
 * hasPriorityDealStatus an ABSOLUTE, tier-overriding rank-1 outcome. Rank 1
 * is compared against every OTHER rank purely by NUMBER first (see the
 * comparator below) — a fixed, permanent rank-1 candidate is therefore
 * NEVER weighed against a lower-ranked (by tier) but far more overdue
 * candidate's own `lastObservedAt` at all, since the sort short-circuits on
 * the rank-number comparison before any tiebreak is ever reached. Production
 * showed exactly this: a VERIFIED, unchanged, active/candidate product
 * (Midea) was reselected and successfully inspected every single tick,
 * while an ordinary, far-older, never-yet-successfully-inspected product on
 * the SAME hub (Haier) was repeatedly deferred by the shared detail budget
 * every tick, forever — because it could never even be COMPARED on age
 * against Midea's rank-1 status.
 *
 * The fix: `hasPriorityDealStatus` no longer changes which RANK a candidate
 * occupies at all — the rank is now simply the AI-scheduling tier itself
 * (2/3/4/5, the SAME meaningful tiers as before: never-verified, retry-due,
 * VERIFIED-unblocked, future-cooldown). `hasPriorityDealStatus` remains a
 * real, meaningful signal — but demoted to a TIEBREAK within a tier
 * (exactly the role it already correctly played inside the old rank-5-only
 * branch), never an outright override of tier/age ordering. This is the
 * SAME "merge, then age-first, then priority-status" pattern the earlier
 * rank-5 follow-up already established for future-cooldown products —
 * extended here to EVERY tier, since the identical starvation risk exists
 * in all of them, not just rank 5.
 */
function schedulingRank(tier: 2 | 3 | 4 | 5): 2 | 3 | 4 | 5 {
  return tier;
}

/**
 * Deterministic priority sort + bound — the SAME ordering, every call, for
 * the same input (task's own "rotate deterministically" requirement):
 *
 *   1. schedulingRank() above (== the AI-scheduling tier) — so the scarce
 *      detail/expensive-evaluation capacity a busy tick affords goes first
 *      to whichever tier of product can actually reach DealVerifier this
 *      tick: never-verified, then retry-due, then VERIFIED-unblocked, then
 *      future-cooldown last.
 *
 *   2. WITHIN a tier — starvation-safe rotation follow-up: OLDEST (or
 *      never) price observation FIRST, the PRIMARY tiebreak in every tier
 *      (not just the old future-cooldown-only rank 5) — this is what
 *      actually guarantees rotation reaches every product on a hub,
 *      including ones with an existing active/candidate deal, instead of
 *      one repeatedly-unchanged product with a stable deal sitting at a
 *      permanently-fixed priority forever.
 *
 *   3. hasPriorityDealStatus (true before false) — the truth-refresh safety
 *      signal is NEVER removed, only demoted to a tiebreak: on an exact
 *      observation-age tie, a product with a real active/candidate deal
 *      still gets tried first.
 *
 *   4. largest discountPercent, then 5. url — final deterministic
 *      tiebreaks, unchanged in spirit from before this follow-up.
 *
 * Once a product IS rechecked (any tier), its own last-observed timestamp
 * becomes the FRESHEST in the whole pool, so it naturally sorts to the
 * back of its own tier the next time it lands there — no separate "last
 * rechecked" bookkeeping needed, and no tier is ever permanently
 * monopolized by one candidate. A future-cooldown product is never
 * permanently excluded either way — it is simply tried LAST among tiers,
 * still selected whenever capacity remains after every higher tier is
 * exhausted, so its own factual price still eventually refreshes.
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
    const rankA = schedulingRank(aiSchedulingTier(now, a.aiVerification));
    const rankB = schedulingRank(aiSchedulingTier(now, b.aiVerification));

    if (rankA !== rankB) {
      return rankA - rankB;
    }

    // Starvation-safe rotation, applied uniformly within EVERY tier:
    // oldest (or never) observation first — the PRIMARY key, never a mere
    // tiebreak — see this function's own doc.
    const observedDelta = observedAtMillis(a.lastObservedAt) - observedAtMillis(b.lastObservedAt);

    if (observedDelta !== 0) {
      return observedDelta;
    }

    if (a.hasPriorityDealStatus !== b.hasPriorityDealStatus) {
      return a.hasPriorityDealStatus ? -1 : 1;
    }

    const discountDelta = (b.discountPercent ?? -1) - (a.discountPercent ?? -1);

    if (discountDelta !== 0) {
      return discountDelta;
    }

    return a.url.localeCompare(b.url);
  });

  return sorted.slice(0, limit);
}
