/**
 * The marketing decision: pure orchestration of the deterministic layers. Given stored facts + posting history it
 * answers "is this worth promoting, why/why not, with what angle, on which platforms, when, and what would it say?".
 * No I/O, no AI, no clock — the caller passes `now`.
 */

import { chooseAngle } from "./angles";
import { ACTIVE_MARKETING_PLATFORMS, MARKETING_CHANNELS } from "./channels";
import type { ClaimFacts } from "./claims";
import { validateCopy } from "./claims";
import { MARKETING } from "./config";
import { computeEconomics } from "./economics";
import { checkMarketingEligibility } from "./eligibility";
import { evaluateFatigue, hoursSinceProductPost } from "./fatigue";
import type { CopyInput } from "./render/shared";
import { pickVariant } from "./render/shared";
import { decideSchedule } from "./schedule";
import { computeMarketingScore } from "./score";
import type { AngleChoice, MarketingDealFacts, MarketingPlan, MarketingPlatform, PriorPost, RenderedCopy, ScheduleDecision, VerifiedEconomics } from "./types";

export interface PlanInput {
  facts: MarketingDealFacts;
  history: readonly PriorPost[];
  /** ISO times already occupied per platform (scheduled / published / suggested). */
  occupied: Partial<Record<MarketingPlatform, readonly string[]>>;
  now: Date;
  platforms?: readonly MarketingPlatform[];
  /** Cheapskit destination for previews / copy; the persisted post substitutes the campaign-tagged URL. */
  destinationFor: (platform: MarketingPlatform) => string;
}

export function copyInputFor(facts: MarketingDealFacts, economics: VerifiedEconomics, angle: AngleChoice, destinationUrl: string): CopyInput {
  return {
    dealId: facts.dealId,
    title: facts.productName,
    brand: facts.brand,
    merchant: facts.merchant ?? facts.marketplaceName,
    currentPrice: facts.currentPrice,
    economics,
    angle: angle.angle,
    destinationUrl,
  };
}

export function claimFactsFor(facts: MarketingDealFacts, economics: VerifiedEconomics, platform: MarketingPlatform, destinationUrl: string): ClaimFacts {
  return {
    currentPrice: facts.currentPrice,
    economics,
    rrpAvailable: facts.intelligence?.referenceSource === "official_rrp",
    popularSupported: (facts.clicks30d ?? 0) >= MARKETING.POPULAR_CLICKS_30D,
    destinationUrl,
    platform,
  };
}

export function buildMarketingPlan(input: PlanInput): MarketingPlan {
  const { facts, history, now } = input;
  const platforms = input.platforms ?? ACTIVE_MARKETING_PLATFORMS;
  const economics = computeEconomics(facts, now);
  const eligibility = checkMarketingEligibility(facts, economics, now);
  const fatigue = evaluateFatigue(facts, history, null, now);
  const score = computeMarketingScore({ facts, economics, now, hoursSinceProductPost: hoursSinceProductPost(facts, history, now), penalties: fatigue.penalties });
  const angle = chooseAngle(facts, economics);

  const base = { dealId: facts.dealId, eligibility, economics, score, angle, fatigue, suppressedPlatforms: {}, schedule: {}, previews: {} };

  if (!eligibility.eligible) return { ...base, decision: "SKIP", skipReason: eligibility.reasons[0] ?? "Not eligible." };
  if (!angle) return { ...base, decision: "SKIP", skipReason: "No claim is supported by the stored evidence." };
  if (score.total < MARKETING.MIN_SCORE) return { ...base, decision: "SKIP", skipReason: `Marketing score ${score.total} is below the ${MARKETING.MIN_SCORE} threshold — a legitimate deal, but not worth a post.` };

  const suppressedPlatforms: MarketingPlan["suppressedPlatforms"] = {};
  const schedule: Partial<Record<MarketingPlatform, ScheduleDecision>> = {};
  const previews: Partial<Record<MarketingPlatform, RenderedCopy>> = {};
  const urgent = economics.endsWithin24h;

  for (const platform of platforms) {
    const platformFatigue = evaluateFatigue(facts, history, platform, now);

    if (platformFatigue.suppress) {
      suppressedPlatforms[platform] = platformFatigue.reason ?? "Suppressed by fatigue policy.";
      continue;
    }

    const decision = decideSchedule({ now, score: score.total, urgent, expiresAt: facts.expiresAt, occupied: input.occupied[platform] ?? [] });

    schedule[platform] = decision;

    const url = input.destinationFor(platform);
    const copyInput = copyInputFor(facts, economics, angle, url);
    const variant = pickVariant(`${facts.dealId}|${platform}`);
    const text = MARKETING_CHANNELS[platform].render(copyInput, variant);

    previews[platform] = { platform, text, source: "deterministic", validation: validateCopy(text, claimFactsFor(facts, economics, platform, url)), variant };
  }

  const schedulable = platforms.filter((platform) => schedule[platform] && schedule[platform]!.action !== "SKIP");

  if (schedulable.length === 0) {
    const reason = platforms.every((platform) => suppressedPlatforms[platform])
      ? (Object.values(suppressedPlatforms)[0] ?? "Suppressed by fatigue policy.")
      : (Object.values(schedule).find((d) => d?.action === "SKIP") as { reason: string } | undefined)?.reason ?? "No platform can post it.";

    return { ...base, decision: "SKIP", skipReason: reason, suppressedPlatforms, schedule, previews };
  }

  return { ...base, decision: "PROMOTE", skipReason: null, suppressedPlatforms, schedule, previews };
}
