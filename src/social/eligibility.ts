/**
 * Pure eligibility policy for turning a deal into a social post candidate. No
 * database — src/social/service.ts loads the deal and calls this.
 *
 * A "policy" is just a function of (deal facts, now) -> verdict. This makes
 * the business rule an explicit, swappable, testable input rather than a
 * hardcoded threshold — see this task's own "do not automatically choose a
 * business threshold such as score >= 80 unless one already exists" and
 * "support eligibility policy as an explicit configurable/pure function"
 * requirements. `defaultSocialEligibilityPolicy` is the only policy actually
 * wired up today (src/social/service.ts's default), and it does not look at
 * `score` at all — `score` is exposed on the input purely so a FUTURE policy
 * can use it without a signature change.
 */

import type { DealStatus } from "@/deals/types";

export interface DealEligibilityInput {
  status: DealStatus;
  startsAt: string;
  expiresAt: string | null;
  /** Exposed for a future policy — the default policy ignores this. */
  score: number;
}

export interface EligibilityVerdict {
  eligible: boolean;
  /** Human-readable reason, set whenever eligible is false — surfaced directly in the admin action's error feedback. */
  reason?: string;
}

export type SocialEligibilityPolicy = (deal: DealEligibilityInput, now: Date) => EligibilityVerdict;

/**
 * Requires a currently active/public deal — the same "currently live"
 * predicate the public `deals` RLS policy enforces
 * (supabase/migrations/0002_platform_foundation.sql):
 * `status = 'active' AND starts_at <= now() AND (expires_at IS NULL OR
 * expires_at > now())`. A social post should never be generated for a deal a
 * visitor could not actually see on Cheapskit yet.
 */
export const defaultSocialEligibilityPolicy: SocialEligibilityPolicy = (deal, now) => {
  if (deal.status !== "active") {
    return { eligible: false, reason: `Deal status is "${deal.status}", not "active".` };
  }

  if (new Date(deal.startsAt).getTime() > now.getTime()) {
    return { eligible: false, reason: "Deal has not started yet." };
  }

  if (deal.expiresAt !== null && new Date(deal.expiresAt).getTime() <= now.getTime()) {
    return { eligible: false, reason: "Deal has already expired." };
  }

  return { eligible: true };
};
