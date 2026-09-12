/**
 * Server-only reads for the Daily Social Deal Desk (Admin → Growth →
 * Social). Reuses `social_posts` exactly as it already exists — a
 * "candidate" here is simply every row sharing one `campaign_id` created
 * TODAY (Asia/Kuala_Lumpur). No new table, no second social subsystem.
 *
 * Schema-capability aware (task Part 26/37): the manual-workflow columns
 * this feature reads (`manual_status`, `preparing_by`, `ai_caption`, ...)
 * come from migration 0030, which may not be applied yet — a missing
 * column degrades this ONE panel to `{status:"unavailable"}`, never a
 * thrown exception, using the SAME classifier already proven for
 * `shopee_listing_refresh_state` (src/lib/db/schema-capability.ts).
 *
 * Never throws. Every query is bounded (today's candidates only, capped at
 * SOCIAL_DESK_MAX_CANDIDATES) — never a full-table scan on every page load.
 */

import "server-only";

import { startOfTodayInMalaysia } from "@/lib/admin/analytics/date-range";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { classifyDbError, createSchemaCircuitBreaker } from "@/lib/db/schema-capability";
import { deriveSocialEventType, socialDeskEventLabel } from "@/social/desk-event-label";
import { computeSocialDeskRankScore } from "@/social/desk-ranking";
import { generateCaption } from "@/social/caption";

import {
  SOCIAL_DESK_PLATFORMS,
  type SocialDeskCandidate,
  type SocialDeskManualStatus,
  type SocialDeskPlatform,
  type SocialDeskPlatformState,
  type SocialDeskTodayView,
} from "./types";

export const SOCIAL_DESK_MAX_CANDIDATES = 100;
const SHOPEE_MARKETPLACE_SLUG = "shopee";

const schemaCircuitBreaker = createSchemaCircuitBreaker();

interface RawSocialPostRow {
  id: string;
  campaign_id: string | null;
  product_id: string | null;
  deal_id: string | null;
  platform: string;
  status: string;
  manual_status: SocialDeskManualStatus;
  posted_by: string | null;
  ai_caption: string | null;
  ai_caption_fingerprint: string | null;
  ai_caption_source: "deepseek" | "fallback" | null;
  preparing_by: string | null;
  preparing_until: string | null;
  caption: string;
  destination_url: string | null;
  image_url: string | null;
  source_current_price: number | string | null;
  source_reference_price: number | string | null;
  created_at: string;
  product: { name: string; slug: string } | null;
  deal: { score: number | string; listing: { marketplace: { name: string; slug: string } | null } | null } | null;
}

function toNumber(value: number | string | null): number {
  return value === null ? 0 : Number(value);
}

function toNullableNumber(value: number | string | null): number | null {
  return value === null ? null : Number(value);
}

const SELECT_COLUMNS = `
  id, campaign_id, product_id, deal_id, platform, status, manual_status, posted_by,
  ai_caption, ai_caption_fingerprint, ai_caption_source, preparing_by, preparing_until,
  caption, destination_url, image_url, source_current_price, source_reference_price, created_at,
  product:products ( name, slug ),
  deal:deals ( score, listing:listings ( marketplace:marketplaces ( name, slug ) ) )
`;

function buildPlatformState(row: RawSocialPostRow, facts: { currentPrice: number; previousPrice: number | null; source: string }): SocialDeskPlatformState {
  const fallbackCaption = generateCaption(
    {
      productTitle: row.product?.name ?? "",
      currentPrice: facts.currentPrice,
      referencePrice: facts.previousPrice,
      discountPercent: facts.previousPrice && facts.previousPrice > facts.currentPrice ? ((facts.previousPrice - facts.currentPrice) / facts.previousPrice) * 100 : null,
      savingsAmount: facts.previousPrice && facts.previousPrice > facts.currentPrice ? facts.previousPrice - facts.currentPrice : null,
      marketplaceName: facts.source,
      destinationUrl: row.destination_url ?? "",
    },
    row.platform as SocialDeskPlatform
  );

  return {
    socialPostId: row.id,
    platform: row.platform as SocialDeskPlatform,
    manualStatus: row.manual_status,
    postedBy: row.posted_by,
    aiCaption: row.ai_caption,
    aiCaptionFingerprint: row.ai_caption_fingerprint,
    aiCaptionSource: row.ai_caption_source,
    fallbackCaption,
    preparingBy: row.preparing_by,
    preparingUntil: row.preparing_until,
  };
}

interface PriorCampaignSummary {
  campaignId: string;
  dealId: string | null;
  createdAt: string;
}

/**
 * Groups TODAY's rows by campaign, resolves each campaign's event type by
 * comparing against the product's most recent EARLIER published campaign
 * (a display-only classification — never re-derives or duplicates the
 * actual creation-time eligibility decision in src/social/sale-event.ts,
 * which already ran before any of these rows could exist at all).
 */
function classifyCampaigns(
  todayRows: RawSocialPostRow[],
  priorCampaignsByProduct: Map<string, PriorCampaignSummary[]>,
  now: Date
): SocialDeskCandidate[] {
  const byCampaign = new Map<string, RawSocialPostRow[]>();

  for (const row of todayRows) {
    if (!row.campaign_id) continue; // legacy/manual rows never appear in the Desk

    const list = byCampaign.get(row.campaign_id) ?? [];

    list.push(row);
    byCampaign.set(row.campaign_id, list);
  }

  const candidates: SocialDeskCandidate[] = [];

  for (const [campaignId, rows] of byCampaign) {
    const representative = rows[0];

    if (!representative.product_id || !representative.product) continue;

    const currentPrice = toNumber(representative.source_current_price);
    const previousPriceRaw = toNullableNumber(representative.source_reference_price);
    const previousPrice = previousPriceRaw !== null && previousPriceRaw > currentPrice ? previousPriceRaw : null;
    const savingsAmount = previousPrice !== null ? previousPrice - currentPrice : null;
    const discountPercent = previousPrice !== null && previousPrice > 0 ? (savingsAmount! / previousPrice) * 100 : null;
    const marketplaceName = representative.deal?.listing?.marketplace?.name ?? "Cheapskit";
    const isSourceShopee = representative.deal?.listing?.marketplace?.slug === SHOPEE_MARKETPLACE_SLUG;
    const dealScore = toNumber(representative.deal?.score ?? 0);

    const priorCampaigns = (priorCampaignsByProduct.get(representative.product_id) ?? []).filter(
      (prior) => prior.campaignId !== campaignId && new Date(prior.createdAt).getTime() < new Date(representative.created_at).getTime()
    );

    const isFirstCampaignForProduct = priorCampaigns.length === 0;
    const lastPrior = priorCampaigns.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0] ?? null;
    const isDifferentDealThanLastPublished = lastPrior !== null && lastPrior.dealId !== representative.deal_id;
    const isMaterialRepost = lastPrior !== null && lastPrior.dealId === representative.deal_id;

    const eventType = deriveSocialEventType({ isFirstCampaignForProduct, isDifferentDealThanLastPublished, isMaterialRepost, isShopee: isSourceShopee });

    const ageHours = (now.getTime() - new Date(representative.created_at).getTime()) / (60 * 60 * 1000);
    const rankScore = computeSocialDeskRankScore({
      campaignId,
      dealScore,
      discountPercent,
      savingsAmount,
      ageHours,
      // Deliberately always 0 — click-demand ranking is explicitly NOT
      // implemented (task: "FINAL SOCIAL DESK PRE-LAUNCH HARDENING"
      // section 12). Do not wire a real click join here without an
      // explicit follow-up task.
      recentClickCount: 0,
      sourceIsTrusted: true,
    });

    const platforms = {} as Record<SocialDeskPlatform, SocialDeskPlatformState>;

    for (const platform of SOCIAL_DESK_PLATFORMS) {
      const row = rows.find((candidate) => candidate.platform === platform);

      if (row) {
        platforms[platform] = buildPlatformState(row, { currentPrice, previousPrice, source: marketplaceName });
      }
    }

    const isComplete = SOCIAL_DESK_PLATFORMS.every((platform) => {
      const state = platforms[platform];

      return !state || state.manualStatus === "posted" || state.manualStatus === "skipped";
    });

    candidates.push({
      campaignId,
      productId: representative.product_id,
      productName: representative.product.name,
      productSlug: representative.product.slug,
      imageUrl: representative.image_url,
      destinationUrl: representative.destination_url ?? "",
      marketplaceName,
      currentPrice,
      previousPrice,
      savingsAmount,
      discountPercent,
      dealScore,
      createdAt: representative.created_at,
      eventType,
      eventLabel: socialDeskEventLabel(eventType),
      rankScore,
      isSourceShopee,
      isComplete,
      platforms,
    });
  }

  return candidates.sort((a, b) => (b.rankScore !== a.rankScore ? b.rankScore - a.rankScore : a.campaignId.localeCompare(b.campaignId)));
}

const UNAVAILABLE_VIEW: SocialDeskTodayView = {
  status: "unavailable",
  candidates: [],
  monitoredProductCount: 0,
  mostRecentQualificationAt: null,
};

export async function loadSocialDeskTodayView(now: Date = new Date()): Promise<SocialDeskTodayView> {
  if (schemaCircuitBreaker.isConfirmedMissing()) {
    return { ...UNAVAILABLE_VIEW, reason: "FEATURE_SCHEMA_MISSING" };
  }

  try {
    const todayStartIso = startOfTodayInMalaysia(now).toISOString();

    const { data: todayData, error: todayError } = await supabaseAdmin
      .from("social_posts")
      .select(SELECT_COLUMNS)
      .not("campaign_id", "is", null)
      .gte("created_at", todayStartIso)
      .order("created_at", { ascending: false })
      .limit(SOCIAL_DESK_MAX_CANDIDATES * SOCIAL_DESK_PLATFORMS.length);

    if (todayError) {
      if (schemaCircuitBreaker.observe(todayError)) {
        return { ...UNAVAILABLE_VIEW, reason: "FEATURE_SCHEMA_MISSING" };
      }

      console.error("[social-desk] today query failed:", todayError.message);

      return { ...UNAVAILABLE_VIEW, reason: "UNEXPECTED_DB_ERROR" };
    }

    const todayRows = (todayData ?? []) as unknown as RawSocialPostRow[];
    const productIds = Array.from(new Set(todayRows.map((row) => row.product_id).filter((id): id is string => Boolean(id))));

    // ONE batched query for every candidate's prior campaign history —
    // never one query per candidate (task section 38: no N+1).
    const { data: priorData, error: priorError } = productIds.length
      ? await supabaseAdmin
          .from("social_posts")
          .select("campaign_id, product_id, deal_id, created_at, status")
          .in("product_id", productIds)
          .eq("status", "published")
          .not("campaign_id", "is", null)
      : { data: [], error: null };

    if (priorError && !schemaCircuitBreaker.observe(priorError)) {
      console.error("[social-desk] prior-campaign history query failed:", priorError.message);
    }

    const priorCampaignsByProduct = new Map<string, PriorCampaignSummary[]>();

    for (const row of (priorData ?? []) as Array<{ campaign_id: string; product_id: string | null; deal_id: string | null; created_at: string }>) {
      if (!row.product_id) continue;

      const list = priorCampaignsByProduct.get(row.product_id) ?? [];

      list.push({ campaignId: row.campaign_id, dealId: row.deal_id, createdAt: row.created_at });
      priorCampaignsByProduct.set(row.product_id, list);
    }

    const candidates = classifyCampaigns(todayRows, priorCampaignsByProduct, now).slice(0, SOCIAL_DESK_MAX_CANDIDATES);

    const [{ count: monitoredProductCount }, { data: mostRecentRow }] = await Promise.all([
      supabaseAdmin.from("products").select("id", { count: "exact", head: true }).eq("status", "active"),
      supabaseAdmin.from("social_posts").select("created_at").not("campaign_id", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);

    return {
      status: "ok",
      candidates,
      monitoredProductCount: monitoredProductCount ?? 0,
      mostRecentQualificationAt: (mostRecentRow as { created_at: string } | null)?.created_at ?? null,
    };
  } catch (error) {
    const reason = classifyDbError(error);

    if (reason === "FEATURE_SCHEMA_MISSING") {
      schemaCircuitBreaker.observe(error);
    } else {
      console.error("[social-desk] loadSocialDeskTodayView threw unexpectedly:", error);
    }

    return { ...UNAVAILABLE_VIEW, reason };
  }
}
