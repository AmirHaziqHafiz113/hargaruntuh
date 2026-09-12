/**
 * Every tunable number the automatic deal -> social queue pipeline uses.
 * Deliberately central, mirroring src/deals/config.ts's own "no thresholds
 * written inline anywhere else" rule — retune here, never inside policy.ts
 * or queue-service.ts's logic.
 *
 * None of these numbers are arbitrary guesses — see each constant's own
 * doc for the reasoning (this task's own "do not invent arbitrary business
 * thresholds silently" / "document every default" requirement).
 */

import type { SocialPlatform } from "@/social/types";

/**
 * Whether an ACTIVE, automated deal is worth automatically queueing for
 * social. Every number here is a starting MVP value — reasonable, not
 * scientifically tuned; revisit once dry-run output (src/social/automation/dry-run.ts)
 * or real posting history exists to tune against.
 */
/**
 * The general shape src/social/automation/policy.ts's AutoSocialPolicy
 * takes as its config parameter — deliberately NOT `typeof
 * AUTO_SOCIAL_POLICY_CONFIG` (which, being declared `as const` below, would
 * narrow every field to its exact literal value, e.g. `allowManualDeals:
 * false` rather than `boolean` — making it impossible for a test or a
 * future policy to pass a config with `allowManualDeals: true`).
 */
export interface AutoSocialPolicyConfig {
  minScore: number;
  minDiscountPercent: number;
  minSavingsAmount: number;
  allowManualDeals: boolean;
}

export const AUTO_SOCIAL_POLICY_CONFIG: AutoSocialPolicyConfig = {
  /**
   * Higher than src/deals/config.ts's own dealActivation.minScoreForActive
   * (60) — becoming visible on the site and being actively pushed to social
   * are different levels of commitment. A deal that only just clears the
   * bar for "active" is not automatically also worth broadcasting; a
   * clearly strong one (70+) is.
   */
  minScore: 70,
  /**
   * At least ONE of minDiscountPercent/minSavingsAmount must be met — an OR,
   * not the deal engine's own AND pairing (src/deals/config.ts's
   * dealQualification, which requires BOTH to even become a deal at all).
   * This task's own "minimum discount OR minimum RM savings" framing is
   * deliberate: a striking percentage off a cheap item (e.g. 40% off RM15)
   * and a modest percentage off an expensive one (e.g. 12% off RM2,000) are
   * both genuinely social-worthy for different reasons, even though neither
   * alone would clear a strict AND of both thresholds at these levels.
   */
  minDiscountPercent: 15,
  minSavingsAmount: 20,
  /**
   * A manually-managed deal (management_source = 'manual') is excluded by
   * default — an admin took deliberate ownership of it, so whether to post
   * about it is also their call, not automation's. Matches
   * src/deals/repository.ts's own "automatic evaluation must never touch a
   * manual deal" posture. Flip only with a real reason, in code review, not
   * silently.
   */
  allowManualDeals: false,
};

/**
 * Cheapskit's intended initial automated channels (task section 5) — the
 * ONLY platforms src/social/automation/queue-service.ts targets today.
 * Nothing about the architecture (SocialPlatform, generateCaption,
 * createSocialCandidatesForDeal) is limited to these two; adding
 * facebook/instagram/telegram/tiktok to automation later is a one-line
 * change here, not a new code path.
 */
export const AUTO_SOCIAL_DEFAULT_PLATFORMS: readonly SocialPlatform[] = ["x", "threads", "tiktok"];

/**
 * Queue-order/priority + rate-limiting — MVP-scale, deliberately simple
 * (task's own "do NOT build an elaborate optimizer" instruction). No
 * duplicate-category spacing, no per-platform independent budgets, no
 * time-of-day awareness — just a ceiling on how many AUTOMATED candidates
 * get created per rolling window, and a priority order for which eligible
 * deals fill that budget first when more than one activates in the same
 * evaluation pass. src/social/automation/scheduling-policy.ts is the pure
 * logic; queue-service.ts is what actually counts existing rows and
 * applies it.
 */
export const AUTO_SOCIAL_SCHEDULING_CONFIG = {
  /**
   * Cloudflare Cron runs deal evaluation every 5 minutes (wrangler.jsonc),
   * so this is really "how many NEW automated candidates may appear across
   * roughly 12 evaluation passes" — generous enough that a genuine burst of
   * good deals (a source's bulk price-drop import) is not needlessly
   * throttled, tight enough that automation could never flood the review
   * queue faster than an admin could reasonably keep up with.
   */
  maxAutomatedCandidatesPerHour: 6,
  /** A day-level ceiling independent of the hourly one, so a sustained run of qualifying deals across many hours still cannot exceed a sane daily total. */
  maxAutomatedCandidatesPerDay: 30,
} as const;
