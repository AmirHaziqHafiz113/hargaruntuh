/**
 * Pure policy deciding whether an active deal should automatically become
 * a social candidate. No database — src/social/automation/queue-service.ts
 * (evaluation-time) and src/social/automation/dry-run.ts (read-only
 * analysis) both load deal facts and hand them here.
 *
 * Uses FACTUAL deal data only (task's own "use factual deal data only"
 * requirement) — score, discount, savings, status, management source. No
 * external signal, no AI judgement, nothing this policy could not explain
 * by pointing at a stored number.
 *
 * A "policy" is a function of (deal facts, config) -> verdict — deliberately
 * mirroring src/social/eligibility.ts's own SocialEligibilityPolicy shape
 * (a swappable, explicit, testable input, never a hardcoded threshold
 * scattered through call sites). This is a genuinely SEPARATE policy from
 * that one: eligibility.ts's defaultSocialEligibilityPolicy answers "is
 * this deal live enough to ever post about, manually or automatically" (an
 * admin still overrides nothing else); this one additionally answers "is
 * it GOOD enough to post about WITHOUT an admin choosing to" — the
 * automatic-specific bar layered on top.
 */

import type { DealStatus, ManagementSource } from "@/deals/types";

import { AUTO_SOCIAL_POLICY_CONFIG, type AutoSocialPolicyConfig } from "./config";

export interface AutoSocialPolicyInput {
  status: DealStatus;
  managementSource: ManagementSource;
  score: number;
  discountPercent: number | null;
  savingsAmount: number | null;
  /** Exposed for a future policy — the default policy below does not use it. Mirrors src/social/eligibility.ts's own "expose fields a future policy might need" precedent. */
  marketplaceSlug?: string;
  currentPrice?: number;
  previousPrice?: number | null;
}

export interface AutoSocialPolicyVerdict {
  eligible: boolean;
  /** Human-readable reason, set whenever eligible is false — surfaced directly in dry-run output (src/social/automation/dry-run.ts). */
  reason?: string;
}

export type AutoSocialPolicy = (input: AutoSocialPolicyInput, config: AutoSocialPolicyConfig) => AutoSocialPolicyVerdict;

/**
 * Decision order (first failing check wins — every branch's reason is
 * specific, never a generic "not eligible"):
 *   1. status must be "active" — this alone excludes candidate, hidden,
 *      rejected, and expired deals (task's own explicit exclusion list;
 *      none of those four is ever "active").
 *   2. management_source must be "automated", unless config.allowManualDeals
 *      is set — an admin who took ownership of a deal decides separately
 *      whether to post about it.
 *   3. score must clear config.minScore.
 *   4. discountPercent OR savingsAmount must clear its own minimum — an
 *      OR, not AND (see config.ts's own doc for why).
 */
export const defaultAutoSocialPolicy: AutoSocialPolicy = (
  input,
  config = AUTO_SOCIAL_POLICY_CONFIG
): AutoSocialPolicyVerdict => {
  if (input.status !== "active") {
    return { eligible: false, reason: `Deal status is "${input.status}", not "active".` };
  }

  if (input.managementSource === "manual" && !config.allowManualDeals) {
    return { eligible: false, reason: "Deal is manually managed — automatic social generation is not enabled for manual deals." };
  }

  if (input.score < config.minScore) {
    return { eligible: false, reason: `Score ${input.score} is below the minimum of ${config.minScore}.` };
  }

  const discountOk = input.discountPercent !== null && input.discountPercent >= config.minDiscountPercent;
  const savingsOk = input.savingsAmount !== null && input.savingsAmount >= config.minSavingsAmount;

  if (!discountOk && !savingsOk) {
    return {
      eligible: false,
      reason: `Neither discount (${input.discountPercent ?? 0}%) nor savings (RM${input.savingsAmount ?? 0}) meets the minimum (${config.minDiscountPercent}% or RM${config.minSavingsAmount}).`,
    };
  }

  return { eligible: true };
};
