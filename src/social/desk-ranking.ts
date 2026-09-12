/**
 * Daily Social Deal Desk — deterministic carousel ranking (task section
 * 12). Pure, no database, no DeepSeek. Weights centralized here — never
 * duplicated inline in the query layer or a component.
 *
 * Deliberately simple (matches this codebase's own "do NOT build an
 * elaborate optimizer" convention already established in
 * src/social/automation/scheduling-policy.ts): a fixed weighted sum of a
 * handful of already-known facts, ties broken by campaignId for full
 * determinism.
 */

export interface SocialDeskRankInput {
  campaignId: string;
  dealScore: number;
  discountPercent: number | null;
  savingsAmount: number | null;
  /** Hours since this campaign's candidate was created — smaller is fresher. */
  ageHours: number;
  /**
   * NOT CURRENTLY WIRED TO REAL DATA (task: "FINAL SOCIAL DESK PRE-LAUNCH
   * HARDENING" section 12 — "do not falsely suggest click demand currently
   * affects ranking"). Every caller today (src/lib/admin/social-desk/today-queries.ts)
   * always passes `0`, so this term is always inert in practice — kept as
   * a typed parameter (rather than removed) purely so a FUTURE affiliate-
   * click join can wire it in later without a signature change, per this
   * task's own option A. Do not build that join now.
   */
  recentClickCount: number;
  /** True for a trusted, non-web-crawl retailer or a Shopee-qualified deal — false only for a source this codebase already treats as lower-confidence. Exposed so a future policy can use it; every current source is `true`. */
  sourceIsTrusted: boolean;
}

/** Every weight in one place — retune here only. */
export const SOCIAL_DESK_RANK_WEIGHTS = {
  dealScore: 1,
  /** Capped contribution — a 90% discount on a RM5 item should not automatically outrank a well-scored RM2,000 item. */
  discountPercent: 0.3,
  /** RM savings, log-dampened below — large absolute savings matter, but linearly would let one very expensive item dominate every other factor. */
  savingsAmount: 8,
  /** Freshness bonus — decays linearly to 0 over 24h, rewarding a just-created candidate over one that has sat all day, without punishing anything still within today's MYT window. */
  freshnessMaxBonus: 10,
  freshnessDecayHours: 24,
  /** Would nudge rank up per affiliate click — currently inert, since `recentClickCount` is always 0 today (see that field's own doc). Kept centralized/documented rather than deleted, for when a real click join is added later. */
  clickWeight: 0.5,
  /** A small, explicit penalty for a source this codebase does not yet treat as fully trusted — never zero, never disqualifying. */
  untrustedPenalty: 5,
} as const;

function freshnessBonus(ageHours: number): number {
  const { freshnessMaxBonus, freshnessDecayHours } = SOCIAL_DESK_RANK_WEIGHTS;
  const remaining = freshnessMaxBonus * (1 - ageHours / freshnessDecayHours);

  return Math.max(0, remaining);
}

/** Higher is better. Never negative infinity/NaN — every input is a plain finite number by construction (callers derive these from already-validated stored facts). */
export function computeSocialDeskRankScore(input: SocialDeskRankInput): number {
  const w = SOCIAL_DESK_RANK_WEIGHTS;
  const cappedDiscount = Math.min(input.discountPercent ?? 0, 80);
  const dampedSavings = Math.log10(1 + Math.max(0, input.savingsAmount ?? 0)) * w.savingsAmount;

  let score = input.dealScore * w.dealScore + cappedDiscount * w.discountPercent + dampedSavings;

  score += freshnessBonus(input.ageHours);
  score += Math.max(0, input.recentClickCount) * w.clickWeight;

  if (!input.sourceIsTrusted) {
    score -= w.untrustedPenalty;
  }

  return score;
}

/** Highest rank score first; ties broken by campaignId for full determinism (task section 12/K: "ranking deterministic"). */
export function rankSocialDeskCandidates<T extends SocialDeskRankInput>(candidates: readonly T[]): Array<T & { rankScore: number }> {
  return candidates
    .map((candidate) => ({ ...candidate, rankScore: computeSocialDeskRankScore(candidate) }))
    .sort((a, b) => {
      const diff = b.rankScore - a.rankScore;

      return diff !== 0 ? diff : a.campaignId.localeCompare(b.campaignId);
    });
}
