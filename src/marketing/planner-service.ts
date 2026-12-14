/**
 * The planner: loads stored deals + posting history, runs the pure marketing plan for each, and for the best few
 * PROMOTE decisions creates review-ready social_posts candidates (status `pending_review`) through the existing
 * createSocialCandidatesForDeal. It NEVER approves, schedules or publishes — a human (or the existing scheduler once
 * publishing is enabled) moves a candidate forward. AI is optional, capped, and always re-validated.
 *
 * Request cost is bounded: 3 reads + per created deal ~(2 + 2 per platform) social-service requests + at most one
 * DeepSeek request per deal (capped by MARKETING.AI_MAX_CALLS_PER_RUN).
 */

import "server-only";

import { buildSocialDestinationUrl } from "@/social/destination";
import { createSocialCandidatesForDeal, type MarketingCopyProvider } from "@/social/service";

import { finalizeCopy, requestAiTemplates, type AiCaller, type AiTemplates } from "./ai-copy";
import { ACTIVE_MARKETING_PLATFORMS } from "./channels";
import { isMarketingAiEnabled, MARKETING } from "./config";
import { loadActiveDealFacts, loadPostingHistory, occupiedSlots } from "./facts-loader";
import { buildMarketingPlan, claimFactsFor, copyInputFor } from "./plan";
import type { MarketingDealFacts, MarketingPlan, MarketingPlatform, PriorPost } from "./types";

export const MARKETING_ENGINE_VERSION = "marketing-v1";

export interface PlannerOptions {
  now?: Date;
  /** Max candidates to create this run. */
  maxCreate?: number;
  /** When false, no DeepSeek request is ever made (deterministic copy only). */
  allowAi?: boolean;
  /** Injectable for tests; defaults to the real DeepSeek client (lazily imported). */
  aiCaller?: AiCaller;
}

export interface PlannerResult {
  status: "ok" | "unavailable";
  considered: number;
  promote: number;
  created: number;
  aiRequests: number;
  skippedReasons: Record<string, number>;
  createdPosts: Array<{ dealId: string; platform: string; postId: string }>;
}

async function defaultAiCaller(): Promise<AiCaller> {
  const { callDeepSeekChatJSON } = await import("@/ai/deepseek/client");

  return (input) => callDeepSeekChatJSON(input);
}

export function planDeals(facts: readonly MarketingDealFacts[], history: readonly PriorPost[], now: Date, platforms: readonly MarketingPlatform[] = ACTIVE_MARKETING_PLATFORMS): MarketingPlan[] {
  const plans: MarketingPlan[] = [];
  const claimed: PriorPost[] = [...history];

  for (const dealFacts of facts) {
    const occupied = Object.fromEntries(platforms.map((platform) => [platform, occupiedSlots(claimed, platform, now)])) as Partial<Record<MarketingPlatform, string[]>>;
    const plan = buildMarketingPlan({
      facts: dealFacts,
      history: claimed,
      occupied,
      now,
      platforms,
      destinationFor: (platform) => buildSocialDestinationUrl(dealFacts.productSlug ?? "preview", { src: platform, campaign: "preview" }),
    });

    plans.push(plan);
  }

  return plans;
}

export async function runMarketingPlanner(options: PlannerOptions = {}): Promise<PlannerResult> {
  const now = options.now ?? new Date();
  const maxCreate = options.maxCreate ?? MARKETING.PLANNER_MAX_CREATE;
  const result: PlannerResult = { status: "ok", considered: 0, promote: 0, created: 0, aiRequests: 0, skippedReasons: {}, createdPosts: [] };

  const [facts, history] = await Promise.all([loadActiveDealFacts(MARKETING.PLANNER_DEAL_LIMIT, now), loadPostingHistory(now)]);

  if (!facts || !history) return { ...result, status: "unavailable" };

  result.considered = facts.length;

  const factsById = new Map(facts.map((entry) => [entry.dealId, entry]));
  const plans = planDeals(facts, history, now);

  for (const plan of plans) {
    if (plan.decision === "SKIP") {
      const key = plan.skipReason ?? "skipped";

      result.skippedReasons[key] = (result.skippedReasons[key] ?? 0) + 1;
    }
  }

  const promoted = plans.filter((plan) => plan.decision === "PROMOTE").sort((a, b) => b.score.total - a.score.total || a.dealId.localeCompare(b.dealId));

  result.promote = promoted.length;

  let aiCaller: AiCaller | null = null;

  for (const plan of promoted.slice(0, maxCreate)) {
    const dealFacts = factsById.get(plan.dealId);

    if (!dealFacts || !plan.angle) continue;

    const platforms = ACTIVE_MARKETING_PLATFORMS.filter((platform) => plan.schedule[platform] && plan.schedule[platform]!.action !== "SKIP");
    let templates: AiTemplates | null = null;
    const wantsAi = (options.allowAi ?? true) && isMarketingAiEnabled() && plan.score.total >= MARKETING.AI_MIN_SCORE && result.aiRequests < MARKETING.AI_MAX_CALLS_PER_RUN;

    if (wantsAi) {
      aiCaller ??= options.aiCaller ?? (await defaultAiCaller());
      result.aiRequests += 1;
      templates = await requestAiTemplates(
        { title: dealFacts.productName, brand: dealFacts.brand, merchant: dealFacts.merchant ?? dealFacts.marketplaceName, currentPrice: dealFacts.currentPrice, economics: plan.economics, angle: plan.angle.angle, evidence: plan.angle.evidence, platforms },
        aiCaller
      );
    }

    const provider: MarketingCopyProvider = async (socialPlatform, destinationUrl, campaignId) => {
      // The engine renders only for registered marketing channels; any other platform keeps no engine copy.
      if (socialPlatform !== "x" && socialPlatform !== "threads") return null;

      const platform: MarketingPlatform = socialPlatform;
      const rendered = finalizeCopy({
        platform,
        input: copyInputFor(dealFacts, plan.economics, plan.angle!, destinationUrl),
        claimFacts: claimFactsFor(dealFacts, plan.economics, platform, destinationUrl),
        template: templates?.[platform],
      });

      if (!rendered.validation.valid) return null;

      const schedule = plan.schedule[platform];

      return {
        caption: rendered.text,
        angle: plan.angle!.angle,
        score: plan.score.total,
        variant: `${rendered.source}-v${rendered.variant}`,
        record: {
          engine: MARKETING_ENGINE_VERSION,
          decidedAt: now.toISOString(),
          decision: plan.decision,
          score: plan.score,
          angle: { angle: plan.angle!.angle, evidence: plan.angle!.evidence, supported: plan.angle!.supported },
          economics: plan.economics,
          warnings: [...plan.eligibility.warnings, ...plan.fatigue.warnings],
          fatigue: { bypassedCooldown: plan.fatigue.bypassedCooldown },
          copy: { source: rendered.source, variant: rendered.variant, aiRequested: wantsAi, aiTemplateReturned: Boolean(templates?.[platform]) },
          validation: rendered.validation,
          schedule: schedule ?? null,
          suggestedAt: schedule && schedule.action !== "SKIP" ? schedule.at : null,
          attribution: { dealId: dealFacts.dealId, productId: dealFacts.productId, listingId: dealFacts.listingId, platform, angle: plan.angle!.angle, variant: `${rendered.source}-v${rendered.variant}`, campaignId, slot: schedule && schedule.action !== "SKIP" ? schedule.at : null },
        },
      };
    };

    const created = await createSocialCandidatesForDeal(plan.dealId, { platforms, generationSource: "automated", marketingCopy: provider, now });

    if (created.status !== "ok") {
      const reason = created.status === "ineligible" ? created.reason : created.status;

      result.skippedReasons[reason] = (result.skippedReasons[reason] ?? 0) + 1;
      continue;
    }

    for (const post of created.created) {
      if (post.alreadyExisted) continue;

      result.created += 1;
      result.createdPosts.push({ dealId: plan.dealId, platform: post.platform, postId: post.id });
    }

    for (const skippedPlatform of created.skipped ?? []) {
      result.skippedReasons[skippedPlatform.reason] = (result.skippedReasons[skippedPlatform.reason] ?? 0) + 1;
    }
  }

  console.log(`[marketing] planner considered=${result.considered} promote=${result.promote} created=${result.created} aiRequests=${result.aiRequests}`);

  return result;
}
