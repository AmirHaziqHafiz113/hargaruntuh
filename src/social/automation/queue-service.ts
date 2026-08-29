/**
 * The automatic deal -> social queue orchestrator — the one place
 * src/deals/evaluate.ts calls after a batch of deals has just become
 * active. Server-only, best-effort (task's own "social candidate failure
 * MUST NOT make deal evaluation/import fail" / "this is a secondary
 * automation" requirement): every exported function here is documented to
 * NEVER throw.
 *
 * Reuses createSocialCandidatesForDeal (src/social/service.ts) for the
 * actual candidate creation — this file owns policy evaluation, ranking,
 * rate-limiting, and price-state comparison only, never caption
 * generation or the idempotency/insert logic itself.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import { recordOperationalEvent } from "@/operations/monitoring/record-event";

import { createSocialCandidatesForDeal } from "../service";
import type { SocialPlatform } from "../types";
import { AUTO_SOCIAL_DEFAULT_PLATFORMS, AUTO_SOCIAL_POLICY_CONFIG } from "./config";
import { isAutomaticSocialGenerationEnabled } from "./feature-flag";
import { hasDealPriceStateChanged, type PriceState } from "./price-state";
import { defaultAutoSocialPolicy, type AutoSocialPolicy } from "./policy";
import {
  rankQueueCandidates,
  remainingAutoSocialBudget,
  type AutoSocialRateLimitState,
  type QueueCandidateInput,
} from "./scheduling-policy";

const ONE_HOUR_MS = 60 * 60 * 1000;
const ONE_DAY_MS = 24 * ONE_HOUR_MS;

/** What src/deals/evaluate.ts already knows about a deal the instant it activates — no extra query needed to supply this. */
export interface ActivatedDealForAutoSocial extends QueueCandidateInput {
  currentPrice: number;
  referencePrice: number | null;
}

async function loadAutoSocialRateLimitState(now: Date): Promise<AutoSocialRateLimitState | null> {
  try {
    const dayCutoff = new Date(now.getTime() - ONE_DAY_MS).toISOString();

    const { data, error } = await supabaseAdmin
      .from("social_posts")
      .select("created_at")
      .eq("generation_source", "automated")
      .gte("created_at", dayCutoff);

    if (error) {
      console.error("[social-automation] rate-limit state query failed:", error.message);

      return null;
    }

    const hourCutoffMs = now.getTime() - ONE_HOUR_MS;
    const rows = (data ?? []) as Array<{ created_at: string }>;
    const createdLastDay = rows.length;
    const createdLastHour = rows.filter((row) => Date.parse(row.created_at) >= hourCutoffMs).length;

    return { createdLastHour, createdLastDay };
  } catch (error) {
    console.error("[social-automation] rate-limit state query threw:", error);

    return null;
  }
}

interface LatestSnapshotRow {
  platform: string;
  content_version: number;
  source_current_price: number | string | null;
  source_reference_price: number | string | null;
}

/** The most recent (highest content_version) existing candidate's price snapshot, per platform, for one deal — used to decide forceRegenerate. Empty map on any failure (treated as "no known snapshot", which is the safe, create-fresh default). */
async function loadLatestPriceSnapshotsByPlatform(dealId: string): Promise<Map<string, PriceState>> {
  const snapshots = new Map<string, PriceState>();

  try {
    const { data, error } = await supabaseAdmin
      .from("social_posts")
      .select("platform, content_version, source_current_price, source_reference_price")
      .eq("deal_id", dealId);

    if (error) {
      console.error("[social-automation] price-snapshot lookup failed:", error.message);

      return snapshots;
    }

    const latestVersionByPlatform = new Map<string, number>();

    for (const row of (data ?? []) as LatestSnapshotRow[]) {
      const bestSoFar = latestVersionByPlatform.get(row.platform) ?? -1;

      if (row.content_version <= bestSoFar) {
        continue;
      }

      latestVersionByPlatform.set(row.platform, row.content_version);

      if (row.source_current_price === null) {
        snapshots.delete(row.platform);
        continue;
      }

      snapshots.set(row.platform, {
        currentPrice: Number(row.source_current_price),
        referencePrice: row.source_reference_price === null ? null : Number(row.source_reference_price),
      });
    }

    return snapshots;
  } catch (error) {
    console.error("[social-automation] price-snapshot lookup threw:", error);

    return snapshots;
  }
}

async function queueOneDeal(
  deal: ActivatedDealForAutoSocial,
  platforms: readonly SocialPlatform[],
  now: Date
): Promise<number> {
  const snapshots = await loadLatestPriceSnapshotsByPlatform(deal.dealId);
  const live: PriceState = { currentPrice: deal.currentPrice, referencePrice: deal.referencePrice };
  let createdCount = 0;

  for (const platform of platforms) {
    const forceRegenerate = hasDealPriceStateChanged(live, snapshots.get(platform) ?? null);

    const result = await createSocialCandidatesForDeal(deal.dealId, {
      platforms: [platform],
      generationSource: "automated",
      forceRegenerate,
      now,
    });

    if (result.status === "error") {
      await recordOperationalEvent({
        eventType: "social_candidate_generation_failed",
        summary: `Automatic social candidate generation failed for deal ${deal.dealId} (${platform}).`,
        metadata: { dealId: deal.dealId, platform, reason: result.message },
      });
      continue;
    }

    if (result.status === "ineligible" || result.status === "not_found") {
      // Deal changed between activation and now (e.g. expired again within
      // the same evaluation pass) — not a failure worth an event, just a
      // normal race this best-effort pipeline accepts.
      continue;
    }

    if (result.created.some((post) => !post.alreadyExisted)) {
      createdCount += 1;
    }
  }

  return createdCount;
}

/**
 * The one entry point src/deals/evaluate.ts calls after its evaluation
 * loop, once, with every deal that activated in that pass. Never throws —
 * every failure mode (feature disabled, rate-limit query failure, one
 * deal's generation failing) degrades to "skip that deal, keep going",
 * exactly matching this task's "secondary automation" / "best-effort"
 * requirement. Normal policy skips (ineligible score/discount, budget
 * exhausted) are NOT recorded as operational events — only a genuine
 * createSocialCandidatesForDeal failure is (task's own "avoid event spam"
 * requirement).
 */
export async function autoQueueSocialCandidatesForActivatedDeals(
  activatedDeals: readonly ActivatedDealForAutoSocial[],
  now: Date = new Date(),
  policy: AutoSocialPolicy = defaultAutoSocialPolicy,
  platforms: readonly SocialPlatform[] = AUTO_SOCIAL_DEFAULT_PLATFORMS
): Promise<void> {
  try {
    if (!isAutomaticSocialGenerationEnabled()) {
      return;
    }

    if (activatedDeals.length === 0 || platforms.length === 0) {
      return;
    }

    const rateLimitState = await loadAutoSocialRateLimitState(now);

    if (rateLimitState === null) {
      // Cannot confirm remaining budget — fail closed (skip this pass
      // entirely) rather than risk exceeding it; the next evaluation pass
      // (5 minutes later) tries again.
      return;
    }

    let remaining = remainingAutoSocialBudget(rateLimitState);

    if (remaining <= 0) {
      return;
    }

    const ranked = rankQueueCandidates(activatedDeals) as ActivatedDealForAutoSocial[];

    for (const deal of ranked) {
      if (remaining <= 0) {
        break;
      }

      const verdict = policy(
        {
          status: "active",
          managementSource: "automated",
          score: deal.score,
          discountPercent: deal.discountPercent,
          savingsAmount: deal.savingsAmount,
          currentPrice: deal.currentPrice,
          previousPrice: deal.referencePrice,
        },
        AUTO_SOCIAL_POLICY_CONFIG
      );

      if (!verdict.eligible) {
        continue;
      }

      const created = await queueOneDeal(deal, platforms, now);

      remaining -= created;
    }
  } catch (error) {
    console.error("[social-automation] auto-queue threw unexpectedly:", error);
  }
}
