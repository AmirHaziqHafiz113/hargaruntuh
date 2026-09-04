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
 * Combines the truth-refresh safety signal (hasPriorityDealStatus) with the
 * AI-scheduling tier into ONE overall rank, 1 (tried first) through 5
 * (tried last) — the second refinement this follow-up makes: an
 * active/candidate deal with a KNOWN FUTURE cooldown must no longer beat an
 * ORDINARY future-cooldown product either. Every future-cooldown product,
 * active/candidate or not, now shares the SAME lowest rank — production
 * showed an active/candidate deal that is itself unchanged/retry-deferred
 * can otherwise repeatedly win the tick's only safe detail slot forever,
 * starving genuinely rotating (and possibly already-changed) ordinary
 * products of ever being tried at all. Truth refresh is NEVER removed —
 * see this rank's own tiebreak (lastObservedAt oldest-first) below, which
 * is what actually guarantees rotation reaches every product, including
 * active/candidate ones, over time.
 *
 *   1. active/candidate AND currently AI-unblocked (tier 2, 3, or 4) — the
 *      one case where active/candidate status still means "try first":
 *      it is NOT time-blocked, so a real, useful truth-refresh attempt is
 *      immediately possible.
 *   2. ordinary, never verified (tier 2)
 *   3. ordinary, retry due now (tier 3)
 *   4. ordinary, VERIFIED-unblocked (tier 4)
 *   5. ANY future-cooldown product (tier 5), active/candidate or ordinary —
 *      merged into ONE tier; see selectPeriodicRecheckCandidates' own doc
 *      for this tier's own, DIFFERENT tiebreak order (rotation-first).
 */
function schedulingRank(hasPriorityDealStatus: boolean, tier: 2 | 3 | 4 | 5): 1 | 2 | 3 | 4 | 5 {
  if (tier === 5) {
    return 5;
  }

  return hasPriorityDealStatus ? 1 : tier;
}

/**
 * Deterministic priority sort + bound — the SAME ordering, every call, for
 * the same input (task's own "rotate deterministically" requirement):
 *
 *   1-5. schedulingRank() above — truth-refresh safety and AI-scheduling
 *      tier combined, so the scarce detail/expensive-evaluation capacity a
 *      busy tick affords goes first to whichever product can actually
 *      reach DealVerifier this tick, active/candidate or not.
 *
 *   Within ranks 1-4 (every currently AI-unblocked product): largest
 *   discountPercent first, then OLDEST (or never) price observation, then
 *   url — unchanged from before this follow-up.
 *
 *   Within rank 5 (the MERGED future-cooldown tier): OLDEST (or never)
 *   price observation FIRST — deliberately the PRIMARY key here, not a
 *   mere tiebreak — is what actually guarantees rotation: an
 *   active/candidate deal that keeps losing to a fresh detail-only refresh
 *   would otherwise sit at the SAME stale lastObservedAt forever and
 *   perpetually win rank 5's discount-first ordering, exactly the
 *   production starvation this follow-up fixes. hasPriorityDealStatus,
 *   then discountPercent, then url are only reached on an exact
 *   observation tie.
 *
 * Once a product IS rechecked (any rank), its own last-observed timestamp
 * becomes the FRESHEST in the whole pool, so it naturally sorts to the
 * back of rank 5 the next time it ever lands there — no separate "last
 * rechecked" bookkeeping needed. A future-cooldown product is never
 * permanently excluded either way — it is simply tried LAST among ranks,
 * still selected whenever capacity remains after every higher rank is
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
    const rankA = schedulingRank(a.hasPriorityDealStatus, aiSchedulingTier(now, a.aiVerification));
    const rankB = schedulingRank(b.hasPriorityDealStatus, aiSchedulingTier(now, b.aiVerification));

    if (rankA !== rankB) {
      return rankA - rankB;
    }

    if (rankA === 5) {
      // The merged future-cooldown tier: rotation (oldest observation) is
      // the PRIMARY key here, not a tiebreak — see this function's own doc.
      const observedDelta = observedAtMillis(a.lastObservedAt) - observedAtMillis(b.lastObservedAt);

      if (observedDelta !== 0) {
        return observedDelta;
      }

      if (a.hasPriorityDealStatus !== b.hasPriorityDealStatus) {
        return a.hasPriorityDealStatus ? -1 : 1;
      }

      const cooldownDiscountDelta = (b.discountPercent ?? -1) - (a.discountPercent ?? -1);

      if (cooldownDiscountDelta !== 0) {
        return cooldownDiscountDelta;
      }

      return a.url.localeCompare(b.url);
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
