/**
 * Read model for the Marketing Desk. Behind requireAdmin() at the page. Read-only and deterministic: it recomputes the
 * marketing decision for the current active deals from stored evidence (no AI, no external call), and lists the
 * candidates the engine has already queued. Never throws.
 */

import "server-only";

import { loadActiveDealFacts, loadPostingHistory } from "@/marketing/facts-loader";
import { MARKETING } from "@/marketing/config";
import { planDeals } from "@/marketing/planner-service";
import type { MarketingDealFacts, MarketingPlan } from "@/marketing/types";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { isSocialPublishingEnabled } from "@/social/publishing/feature-flag";

export interface DeskDealRow {
  facts: Pick<MarketingDealFacts, "dealId" | "productName" | "brand" | "category" | "merchant" | "marketplaceName" | "currentPrice" | "stock">;
  plan: MarketingPlan;
}

export interface DeskQueuedPost {
  id: string;
  dealId: string | null;
  platform: string;
  status: string;
  caption: string;
  scheduledAt: string | null;
  publishedAt: string | null;
  lastError: string | null;
  externalPostUrl: string | null;
  angle: string | null;
  score: number | null;
  variant: string | null;
  copySource: string | null;
  validationValid: boolean | null;
  violations: string[];
  suggestedAt: string | null;
  scheduleReason: string | null;
  campaignId: string | null;
  createdAt: string;
}

export interface MarketingDeskData {
  publishingEnabled: boolean;
  /** False until migration 0034 is applied — queued posts then show without engine metadata. */
  engineColumnsAvailable: boolean;
  deals: DeskDealRow[] | null;
  queued: DeskQueuedPost[] | null;
  minScore: number;
}

const QUEUE_SELECT = "id, deal_id, platform, status, caption, scheduled_at, published_at, last_error, external_post_url, campaign_id, created_at";

export async function getMarketingDeskData(now: Date = new Date()): Promise<MarketingDeskData> {
  const [facts, history] = await Promise.all([loadActiveDealFacts(MARKETING.PLANNER_DEAL_LIMIT, now), loadPostingHistory(now)]);

  const deals = facts && history
    ? planDeals(facts, history, now)
        .map((plan, index) => ({ facts: facts[index], plan }))
        .sort((a, b) => (a.plan.decision === b.plan.decision ? b.plan.score.total - a.plan.score.total : a.plan.decision === "PROMOTE" ? -1 : 1))
    : null;

  let engineColumnsAvailable = true;
  let result: { data: unknown; error: unknown } = await supabaseAdmin
    .from("social_posts")
    .select(`${QUEUE_SELECT}, marketing, marketing_angle, marketing_score, marketing_variant`)
    .eq("generation_source", "automated")
    .order("created_at", { ascending: false })
    .limit(40);

  if (result.error) {
    engineColumnsAvailable = false;
    result = await supabaseAdmin.from("social_posts").select(QUEUE_SELECT).eq("generation_source", "automated").order("created_at", { ascending: false }).limit(40);
  }

  const queued = result.error
    ? null
    : ((result.data ?? []) as Array<Record<string, unknown>>).map((row): DeskQueuedPost => {
        const marketing = (row.marketing ?? null) as {
          copy?: { source?: string };
          validation?: { valid?: boolean; violations?: Array<{ code?: string }> };
          suggestedAt?: string | null;
          schedule?: { reason?: string } | null;
        } | null;

        return {
          id: String(row.id),
          dealId: typeof row.deal_id === "string" ? row.deal_id : null,
          platform: String(row.platform),
          status: String(row.status),
          caption: String(row.caption),
          scheduledAt: typeof row.scheduled_at === "string" ? row.scheduled_at : null,
          publishedAt: typeof row.published_at === "string" ? row.published_at : null,
          lastError: typeof row.last_error === "string" ? row.last_error : null,
          externalPostUrl: typeof row.external_post_url === "string" ? row.external_post_url : null,
          angle: typeof row.marketing_angle === "string" ? row.marketing_angle : null,
          score: row.marketing_score === null || row.marketing_score === undefined ? null : Number(row.marketing_score),
          variant: typeof row.marketing_variant === "string" ? row.marketing_variant : null,
          copySource: marketing?.copy?.source ?? null,
          validationValid: typeof marketing?.validation?.valid === "boolean" ? marketing.validation.valid : null,
          violations: (marketing?.validation?.violations ?? []).map((violation) => String(violation.code)),
          suggestedAt: marketing?.suggestedAt ?? null,
          scheduleReason: marketing?.schedule?.reason ?? null,
          campaignId: typeof row.campaign_id === "string" ? row.campaign_id : null,
          createdAt: String(row.created_at),
        };
      });

  return { publishingEnabled: isSocialPublishingEnabled(), engineColumnsAvailable, deals, queued, minScore: MARKETING.MIN_SCORE };
}
