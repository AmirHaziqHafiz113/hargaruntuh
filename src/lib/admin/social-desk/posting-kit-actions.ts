"use server";

/**
 * Admin server actions for the Daily Social Deal Desk's Posting Kit (task
 * sections 14-27). Thin, requireAdmin()-gated, delegates all fact/AI logic
 * to src/social/ai-caption.ts and src/social/caption.ts — no second
 * generation implementation. Every write here is scoped to
 * `social_posts.manual_status`/`posted_by`/`preparing_*`/`ai_caption*` —
 * the columns this feature's own migration (0030) added — never the
 * existing `status`/`caption` semantics the automated review/outbox
 * pipeline owns, EXCEPT the one deliberate mirror onto `status`
 * (published/rejected) documented in that migration's own header, which
 * keeps the existing sale-event cooldown engine (src/social/sale-event.ts)
 * working correctly for manually-posted campaigns too.
 */

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/admin";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { classifyDbError } from "@/lib/db/schema-capability";
import { buildDeskCaptionFingerprint, generateDeskCaptions, type DeskCaptionFacts } from "@/social/ai-caption";

import { revalidateSocialDeskCandidate, type SocialDeskDealStatus } from "./revalidate";
import { SOCIAL_DESK_PLATFORMS, type SocialDeskPlatform } from "./types";

const CLAIM_LEASE_MINUTES = 15;
const SOCIAL_PAGE_PATH = "/admin/social";

function revalidateSocialDesk(): void {
  revalidatePath(SOCIAL_PAGE_PATH);
}

export type SocialDeskActionResult = { status: "ok" } | { status: "error"; message: string };

// -----------------------------------------------------------------------------
// Claim / lease (task sections 25/26)
// -----------------------------------------------------------------------------

export interface ClaimResult {
  status: "claimed" | "already_claimed" | "error";
  preparingBy?: string | null;
  message?: string;
}

/**
 * Only ever called from a "Prepare Post" button click (a Server Action,
 * never triggered by rendering the carousel — task section 26). Atomic
 * enough: the UPDATE's own WHERE clause (`preparing_by is null OR
 * preparing_until < now()`) is the guard — Postgres row-level locking means
 * two concurrent claims can never both win the same row, the same pattern
 * already proven for the Shopee refresh queue's claim (src/shopee/refresh-queue.ts).
 */
export async function claimSocialDeskCandidateAction(campaignId: string): Promise<ClaimResult> {
  const admin = await requireAdmin();
  const nowIso = new Date().toISOString();
  const leaseUntil = new Date(Date.now() + CLAIM_LEASE_MINUTES * 60_000).toISOString();

  try {
    const { data: claimedRows, error: claimError } = await supabaseAdmin
      .from("social_posts")
      .update({ preparing_by: admin.email, preparing_until: leaseUntil, updated_at: nowIso })
      .eq("campaign_id", campaignId)
      .or(`preparing_by.is.null,preparing_until.lt.${nowIso}`)
      .select("id");

    if (claimError) {
      console.error("[social-desk] claim update failed:", claimError.message);

      return { status: "error", message: "Could not claim this deal right now." };
    }

    if (claimedRows && claimedRows.length > 0) {
      revalidateSocialDesk();

      return { status: "claimed", preparingBy: admin.email };
    }

    const { data: existing } = await supabaseAdmin.from("social_posts").select("preparing_by").eq("campaign_id", campaignId).limit(1).maybeSingle();

    return { status: "already_claimed", preparingBy: (existing as { preparing_by: string | null } | null)?.preparing_by ?? undefined };
  } catch (error) {
    console.error("[social-desk] claim threw unexpectedly:", error);

    return { status: "error", message: "Something went wrong claiming this deal." };
  }
}

/** Only the current holder can release their own claim early — never lets one admin clear another's active lease. */
export async function releaseSocialDeskCandidateAction(campaignId: string): Promise<SocialDeskActionResult> {
  const admin = await requireAdmin();

  try {
    await supabaseAdmin
      .from("social_posts")
      .update({ preparing_by: null, preparing_until: null, updated_at: new Date().toISOString() })
      .eq("campaign_id", campaignId)
      .eq("preparing_by", admin.email);

    revalidateSocialDesk();

    return { status: "ok" };
  } catch (error) {
    console.error("[social-desk] release threw unexpectedly:", error);

    return { status: "error", message: "Could not release this deal." };
  }
}

// -----------------------------------------------------------------------------
// Mark posted / skipped (task sections 23/24)
// -----------------------------------------------------------------------------

async function updatePostStatus(
  socialPostId: string,
  patch: { manual_status: "posted" | "skipped"; posted_by: string | null; status: "published" | "rejected"; published_at?: string }
): Promise<SocialDeskActionResult> {
  try {
    const { error } = await supabaseAdmin
      .from("social_posts")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", socialPostId)
      .neq("manual_status", "posted"); // never downgrade an already-posted row (e.g. an accidental double "skip")

    if (error) {
      console.error("[social-desk] mark-status update failed:", error.message);

      return { status: "error", message: "Could not update this platform's status." };
    }

    revalidateSocialDesk();

    return { status: "ok" };
  } catch (error) {
    console.error("[social-desk] mark-status threw unexpectedly:", error);

    return { status: "error", message: "Something went wrong updating this platform." };
  }
}

/** task section 23: per-platform only — never affects the other platforms of the same campaign. */
export async function markSocialDeskPlatformPostedAction(socialPostId: string): Promise<SocialDeskActionResult> {
  const admin = await requireAdmin();

  return updatePostStatus(socialPostId, { manual_status: "posted", posted_by: admin.email, status: "published", published_at: new Date().toISOString() });
}

export async function markSocialDeskPlatformSkippedAction(socialPostId: string): Promise<SocialDeskActionResult> {
  await requireAdmin();

  return updatePostStatus(socialPostId, { manual_status: "skipped", posted_by: null, status: "rejected" });
}

/** task section 23: "Mark All Posted" — only when explicitly clicked, affects every platform row of the campaign not already posted/skipped. */
export async function markSocialDeskAllPostedAction(campaignId: string): Promise<SocialDeskActionResult> {
  const admin = await requireAdmin();
  const nowIso = new Date().toISOString();

  try {
    const { error } = await supabaseAdmin
      .from("social_posts")
      .update({ manual_status: "posted", posted_by: admin.email, status: "published", published_at: nowIso, updated_at: nowIso })
      .eq("campaign_id", campaignId)
      .eq("manual_status", "ready");

    if (error) {
      console.error("[social-desk] mark-all-posted update failed:", error.message);

      return { status: "error", message: "Could not mark all platforms posted." };
    }

    revalidateSocialDesk();

    return { status: "ok" };
  } catch (error) {
    console.error("[social-desk] mark-all-posted threw unexpectedly:", error);

    return { status: "error", message: "Something went wrong." };
  }
}

// -----------------------------------------------------------------------------
// AI caption generation + cache (task sections 15-19)
// -----------------------------------------------------------------------------

interface CampaignFactRow {
  id: string;
  platform: string;
  ai_caption: string | null;
  ai_caption_fingerprint: string | null;
  ai_caption_source: "deepseek" | "fallback" | null;
  source_current_price: number | string | null;
  source_reference_price: number | string | null;
  destination_url: string | null;
  product: { name: string } | null;
  deal: { score: number | string; listing: { marketplace: { name: string } | null } | null } | null;
}

function toNumber(value: number | string | null): number {
  return value === null ? 0 : Number(value);
}

export interface GeneratedCaptionsResult {
  status: "ok" | "error";
  message?: string;
  captions?: Record<SocialDeskPlatform, { text: string; source: "deepseek" | "fallback" }>;
}

interface CaptionCacheRow {
  id: string;
  platform: string;
  ai_caption: string | null;
  ai_caption_fingerprint: string | null;
  ai_caption_source: "deepseek" | "fallback" | null;
}

/**
 * Shared fingerprint-cache-or-generate step, given ALREADY-RESOLVED facts —
 * used both by the legacy generateOrFetchSocialDeskCaptionsAction (below,
 * which still derives its own facts from the row's stored
 * source_current_price/source_reference_price) and by
 * prepareSocialDeskPostingKitAction ("FINAL SOCIAL DESK PRE-LAUNCH
 * HARDENING" — which derives facts from the FRESH kit-open revalidation
 * instead). Never re-implemented twice.
 */
async function resolveCachedOrGeneratedCaptions(campaignId: string, facts: DeskCaptionFacts): Promise<GeneratedCaptionsResult> {
  const { data, error } = await supabaseAdmin
    .from("social_posts")
    .select("id, platform, ai_caption, ai_caption_fingerprint, ai_caption_source")
    .eq("campaign_id", campaignId);

  if (error || !data || data.length === 0) {
    if (error) console.error("[social-desk] caption cache row lookup failed:", error.message);

    return { status: "error", message: "Could not load this deal's facts." };
  }

  const rows = data as unknown as CaptionCacheRow[];
  const fingerprint = buildDeskCaptionFingerprint(facts, "cached"); // event type does not affect the fingerprint's own price/fact identity check

  const allCached = rows.every((row) => row.ai_caption && row.ai_caption_fingerprint === fingerprint);

  if (allCached) {
    const captions = {} as Record<SocialDeskPlatform, { text: string; source: "deepseek" | "fallback" }>;

    for (const row of rows) {
      if (SOCIAL_DESK_PLATFORMS.includes(row.platform as SocialDeskPlatform)) {
        captions[row.platform as SocialDeskPlatform] = { text: row.ai_caption as string, source: row.ai_caption_source ?? "fallback" };
      }
    }

    return { status: "ok", captions };
  }

  const generated = await generateDeskCaptions(facts);
  const nowIso = new Date().toISOString();

  await Promise.all(
    rows
      .filter((row) => SOCIAL_DESK_PLATFORMS.includes(row.platform as SocialDeskPlatform))
      .map((row) =>
        supabaseAdmin
          .from("social_posts")
          .update({
            ai_caption: generated.captions[row.platform as SocialDeskPlatform],
            ai_caption_fingerprint: fingerprint,
            ai_caption_source: generated.source,
            ai_caption_generated_at: nowIso,
            updated_at: nowIso,
          })
          .eq("id", row.id)
      )
  );

  revalidateSocialDesk();

  const captions = {} as Record<SocialDeskPlatform, { text: string; source: "deepseek" | "fallback" }>;

  for (const platform of SOCIAL_DESK_PLATFORMS) {
    captions[platform] = { text: generated.captions[platform], source: generated.source };
  }

  return { status: "ok", captions };
}

/**
 * Called when the Posting Kit opens. Derives facts from this row's OWN
 * stored source_current_price/source_reference_price columns — kept
 * exactly as it always was for any existing caller. "FINAL SOCIAL DESK
 * PRE-LAUNCH HARDENING" added prepareSocialDeskPostingKitAction (below) as
 * the NEW combined entry point the Posting Kit actually calls, which
 * revalidates against CURRENT deal/listing facts first — this function is
 * kept, unmodified in behavior, for anything still calling it directly.
 */
export async function generateOrFetchSocialDeskCaptionsAction(campaignId: string): Promise<GeneratedCaptionsResult> {
  await requireAdmin();

  try {
    const { data, error } = await supabaseAdmin
      .from("social_posts")
      .select(
        "id, platform, source_current_price, source_reference_price, destination_url, product:products ( name ), deal:deals ( score, listing:listings ( marketplace:marketplaces ( name ) ) )"
      )
      .eq("campaign_id", campaignId);

    if (error || !data || data.length === 0) {
      if (error) console.error("[social-desk] caption facts query failed:", error.message);

      return { status: "error", message: "Could not load this deal's facts." };
    }

    const rows = data as unknown as CampaignFactRow[];
    const representative = rows[0];
    const currentPrice = toNumber(representative.source_current_price);
    const previousPriceRaw = representative.source_reference_price === null ? null : toNumber(representative.source_reference_price);
    const previousPrice = previousPriceRaw !== null && previousPriceRaw > currentPrice ? previousPriceRaw : null;
    const saving = previousPrice !== null ? previousPrice - currentPrice : null;
    const discountPercent = previousPrice !== null && previousPrice > 0 ? (saving! / previousPrice) * 100 : null;
    const source = representative.deal?.listing?.marketplace?.name ?? "Cheapskit";

    const facts: DeskCaptionFacts = {
      productName: representative.product?.name ?? "",
      currentPrice,
      previousPrice,
      saving,
      discountPercent,
      source,
      category: null,
      dealReason: null,
      dealScore: toNumber(representative.deal?.score ?? 0),
      destinationUrl: representative.destination_url ?? "",
    };

    return await resolveCachedOrGeneratedCaptions(campaignId, facts);
  } catch (error) {
    const reason = classifyDbError(error);

    console.error("[social-desk] caption generation threw unexpectedly:", reason, error);

    return { status: "error", message: "Could not generate captions right now." };
  }
}

// -----------------------------------------------------------------------------
// Kit-open revalidation ("FINAL SOCIAL DESK PRE-LAUNCH HARDENING")
// -----------------------------------------------------------------------------

export interface PrepareSocialDeskPostingKitResult {
  status: "ok" | "invalid" | "error";
  message?: string;
  claim?: ClaimResult;
  deal?: SocialDeskDealStatus;
  postingBlocked?: boolean;
  postingBlockedReason?: string | null;
  captions?: Record<SocialDeskPlatform, { text: string; source: "deepseek" | "fallback" }>;
}

/**
 * The ONE entry point the Posting Kit calls on open (task section 1: "When
 * staff selects 'Prepare Post', before returning usable captions/copy
 * actions, reload the CURRENT persisted state"). Order: claim the lease,
 * revalidate against CURRENT deal/listing/product facts (never the
 * carousel DTO), and — only if the deal is still genuinely valid and not
 * freshness-blocked — resolve captions from those FRESH facts (cache hit
 * or a single regeneration, never a stale-fact caption). An invalid deal
 * releases its own claim (task section 2: "release the preparation lease
 * if appropriate") and generates ZERO DeepSeek calls.
 */
export async function prepareSocialDeskPostingKitAction(campaignId: string): Promise<PrepareSocialDeskPostingKitResult> {
  await requireAdmin();

  const claim = await claimSocialDeskCandidateAction(campaignId);
  const revalidation = await revalidateSocialDeskCandidate(campaignId);

  if (revalidation.status === "error") {
    return { status: "error", message: revalidation.message, claim };
  }

  if (revalidation.status === "invalid") {
    // Nothing for staff to prepare — release the lease immediately rather
    // than holding a 15-minute claim on a deal nobody can act on.
    await releaseSocialDeskCandidateAction(campaignId);

    return { status: "invalid", message: revalidation.reason };
  }

  if (revalidation.postingBlocked) {
    // task section 2/5/6: never generate new copy for a deal staff cannot
    // currently post — zero DeepSeek calls.
    return {
      status: "ok",
      claim,
      deal: revalidation.deal,
      postingBlocked: true,
      postingBlockedReason: revalidation.postingBlockedReason,
    };
  }

  const facts: DeskCaptionFacts = {
    productName: revalidation.deal.productName,
    currentPrice: revalidation.deal.currentPrice,
    previousPrice: revalidation.deal.previousPrice,
    saving: revalidation.deal.savingsAmount,
    discountPercent: revalidation.deal.discountPercent,
    source: revalidation.deal.marketplaceName,
    category: null,
    dealReason: null,
    dealScore: 0,
    destinationUrl: revalidation.deal.destinationUrl,
  };

  const captionsResult = await resolveCachedOrGeneratedCaptions(campaignId, facts);

  return {
    status: "ok",
    claim,
    deal: revalidation.deal,
    postingBlocked: false,
    postingBlockedReason: null,
    captions: captionsResult.status === "ok" ? captionsResult.captions : undefined,
  };
}
