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
 * Scheduled-capacity prioritization follow-up: a product already known to
 * be inside a long AI retry cooldown must not consume the scarce first
 * detail/expensive-evaluation slots ahead of a product that could actually
 * reach DealVerifier this tick. Five tiers, lower number = tried FIRST —
 * mirrors (without re-implementing) the exact real states
 * evaluateAiVerifierEligibility() itself distinguishes (src/deals/
 * ai-verification-state.ts), just evaluated PRE-FETCH from the persisted
 * state alone (the real fingerprint, and therefore a `fingerprint_changed`
 * bypass, is only knowable AFTER a real detail fetch — see this function's
 * own doc for why that is unaffected by this ranking):
 *
 *   2. never verified at all (`aiVerification === null`) — cold start, the
 *      single most likely candidate to produce a fresh, useful AI call.
 *   3. a cooldown-style verdict (UNCERTAIN/INVALID/AI_UNAVAILABLE) whose
 *      OWN persisted nextEligibleAt has already passed — retry is due now.
 *   4. VERIFIED with nextEligibleAt === null — not blocked by any TIMER,
 *      but also unlikely to produce new work unless the fingerprint has
 *      actually changed since, which is not knowable before fetching.
 *   5. a cooldown-style verdict whose nextEligibleAt is still in the
 *      future — a KNOWN, currently-active retry cooldown; last resort.
 *
 * (Tier 1 — active/candidate deals needing truth refresh — is a SEPARATE,
 * higher-priority signal handled directly in the comparator below; see its
 * own doc.)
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
 * Deterministic priority sort + bound — the SAME ordering, every call, for
 * the same input (task's own "rotate deterministically" requirement):
 *
 *   1. an existing candidate/active deal before one without (Priority 1 —
 *      truth-refresh safety; KEPT above every AI-scheduling tier below, so
 *      an active/candidate deal is never deprioritized merely because its
 *      OWN historical Verifier state happens to be mid-cooldown)
 *   2-5. aiSchedulingTier() above (Priorities 2-5) — never-verified and
 *      currently-retry-due products before ones already known to be inside
 *      an active cooldown, so the scarce detail/expensive-evaluation
 *      capacity a busy tick affords goes first to a product that can
 *      actually reach DealVerifier.
 *   6. largest discountPercent first — a tiebreak WITHIN an AI tier, never
 *      allowed to override it (a big card-local discount on a KNOWN-
 *      cooldown product must not jump it ahead of a never-verified one).
 *   7. OLDEST (or never) price observation first — a further tiebreak.
 *   8. url, alphabetically — a final, arbitrary-input-order-independent
 *      tiebreak, never left to object/array iteration order.
 *
 * Priority 7 ALONE already guarantees full rotation over time within a
 * tier, with no separate "last rechecked" bookkeeping needed: once a
 * product is rechecked, its own last-observed timestamp becomes the
 * FRESHEST in the whole pool, so it naturally sorts to the back of its own
 * tier until every other same-tier product has had its own turn. A
 * cooldown product (tier 5) is never permanently excluded either — it is
 * simply tried LAST, still selected whenever capacity remains after every
 * higher tier is exhausted, so its own factual price still eventually
 * refreshes.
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
    if (a.hasPriorityDealStatus !== b.hasPriorityDealStatus) {
      return a.hasPriorityDealStatus ? -1 : 1;
    }

    const tierDelta = aiSchedulingTier(now, a.aiVerification) - aiSchedulingTier(now, b.aiVerification);

    if (tierDelta !== 0) {
      return tierDelta;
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
