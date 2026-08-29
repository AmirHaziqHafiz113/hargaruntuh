/**
 * Server-only social-candidate generation: deal -> social candidate. Read of
 * `deals`/`listings`/`products`/`marketplaces`, write of `social_posts` only
 * — no other table touched, no external network call, no publishing. Every
 * caller must already be behind requireAdmin() (src/lib/auth/admin.ts); this
 * module does not check authorization itself, exactly like every other
 * server-only admin engine in this codebase (src/deals/repository.ts,
 * src/lib/admin/deals/queries.ts, ...).
 *
 * Uses `supabaseAdmin`: `deals` has a public RLS policy, but it only exposes
 * currently-active rows, and this needs the deal's full listing/product/
 * marketplace chain regardless of that policy's shape.
 */

import "server-only";

import type { DealStatus } from "@/deals/types";
import { supabaseAdmin } from "@/lib/supabase-admin";

import { generateCaption } from "./caption";
import { decideSocialCandidateAction, type ExistingCandidateSummary } from "./candidate-decision";
import { buildSocialDestinationUrl } from "./destination";
import { defaultSocialEligibilityPolicy, type SocialEligibilityPolicy } from "./eligibility";
import { resolveSocialImageUrl } from "./media";
import { isSocialPlatform, type SocialGenerationSource, type SocialPlatform } from "./types";

const DEFAULT_PLATFORMS: readonly SocialPlatform[] = ["facebook"];

export interface CreateSocialCandidatesOptions {
  /** Defaults to ["facebook"] — this task deliberately does not auto-select every channel; the admin action always passes an explicit platform. */
  platforms?: readonly SocialPlatform[];
  /** Defaults to defaultSocialEligibilityPolicy (src/social/eligibility.ts) — an explicit, swappable policy input, never a hardcoded threshold. */
  eligibilityPolicy?: SocialEligibilityPolicy;
  /** When true, creates a NEW content_version even if a non-terminal candidate already exists for this deal+platform — the explicit "repost intentionally" escape hatch. Default false: a second call for the same deal+platform is a safe no-op that returns the existing row. Also set internally by src/social/automation/queue-service.ts when a deal's price state has genuinely changed since the last candidate — see src/social/automation/price-state.ts. */
  forceRegenerate?: boolean;
  /** Defaults to "manual" — every existing call site (the admin "Generate Social Post" action) is a human choosing to do this. src/social/automation/queue-service.ts is the only caller that passes "automated". See migration 0016_social_automation.sql. */
  generationSource?: SocialGenerationSource;
  now?: Date;
}

export interface CreatedSocialPostSummary {
  id: string;
  platform: SocialPlatform;
  status: string;
  contentVersion: number;
  /** True when this call found an existing active candidate and returned it unchanged rather than inserting a new row. */
  alreadyExisted: boolean;
}

export type CreateSocialCandidatesResult =
  | { status: "ok"; created: CreatedSocialPostSummary[] }
  | { status: "ineligible"; reason: string }
  | { status: "not_found" }
  | { status: "error"; message: string };

interface DealContextRow {
  id: string;
  status: DealStatus;
  score: number | string;
  current_price: number | string;
  reference_price: number | string | null;
  savings_amount: number | string | null;
  discount_percent: number | string | null;
  starts_at: string;
  expires_at: string | null;
  listing: {
    image_url: string | null;
    marketplace: { name: string } | null;
    product: { name: string; slug: string | null; image_url: string | null } | null;
  } | null;
}

function toNumber(value: unknown): number {
  return Number(value);
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : null;
}

async function loadDealContext(dealId: string): Promise<DealContextRow | null> {
  const { data, error } = await supabaseAdmin
    .from("deals")
    .select(
      `
        id,
        status,
        score,
        current_price,
        reference_price,
        savings_amount,
        discount_percent,
        starts_at,
        expires_at,
        listing:listings!inner (
          image_url,
          marketplace:marketplaces!inner ( name ),
          product:products!inner ( name, slug, image_url )
        )
      `
    )
    .eq("id", dealId)
    .maybeSingle();

  if (error) {
    console.error("[social-service] deal context load failed:", error.message);

    return null;
  }

  return data as unknown as DealContextRow | null;
}

interface ExistingCandidateRow {
  id: string;
  status: string;
  content_version: number;
}

/** Every existing row for this exact (deal, platform) pair, in any order — decideSocialCandidateAction (src/social/candidate-decision.ts) does not depend on ordering. */
async function loadExistingCandidates(
  dealId: string,
  platform: SocialPlatform
): Promise<ExistingCandidateSummary[] | null> {
  const { data, error } = await supabaseAdmin
    .from("social_posts")
    .select("id, status, content_version")
    .eq("deal_id", dealId)
    .eq("platform", platform);

  if (error) {
    console.error("[social-service] existing candidate lookup failed:", error.message);

    return null;
  }

  return ((data ?? []) as ExistingCandidateRow[]).map((row) => ({
    id: row.id,
    status: row.status,
    contentVersion: row.content_version,
  }));
}

async function createOneCandidate(
  dealId: string,
  platform: SocialPlatform,
  context: DealContextRow,
  forceRegenerate: boolean,
  generationSource: SocialGenerationSource
): Promise<CreatedSocialPostSummary | { error: string }> {
  const existing = await loadExistingCandidates(dealId, platform);

  if (existing === null) {
    return { error: "Failed to check for an existing social post candidate." };
  }

  const decision = decideSocialCandidateAction(existing, forceRegenerate);

  if (decision.mode === "reuse") {
    return {
      id: decision.candidate.id,
      platform,
      status: decision.candidate.status,
      contentVersion: decision.candidate.contentVersion,
      alreadyExisted: true,
    };
  }

  const listing = context.listing;
  const product = listing?.product;

  if (!listing || !product) {
    return { error: "Deal's listing/product chain did not resolve." };
  }

  if (!product.slug) {
    return { error: "Product has no public slug — cannot build a Cheapskit destination URL." };
  }

  const destinationUrl = buildSocialDestinationUrl(product.slug);
  const referencePrice = toNullableNumber(context.reference_price);
  const currentPrice = toNumber(context.current_price);

  const caption = generateCaption(
    {
      productTitle: product.name,
      currentPrice,
      referencePrice,
      discountPercent: toNullableNumber(context.discount_percent),
      savingsAmount: toNullableNumber(context.savings_amount),
      marketplaceName: listing.marketplace?.name ?? "Cheapskit",
      destinationUrl,
    },
    platform
  );

  const imageUrl = resolveSocialImageUrl(listing.image_url, product.image_url);

  const { data, error } = await supabaseAdmin
    .from("social_posts")
    .insert({
      deal_id: dealId,
      platform,
      status: "pending_review",
      caption,
      destination_url: destinationUrl,
      image_url: imageUrl,
      content_version: decision.nextVersion,
      generation_source: generationSource,
      source_current_price: currentPrice,
      source_reference_price: referencePrice,
    })
    .select("id, status, content_version")
    .single();

  if (error) {
    console.error("[social-service] candidate insert failed:", error.message);

    return { error: "Failed to save the new social post candidate." };
  }

  const row = data as { id: string; status: string; content_version: number };

  return { id: row.id, platform, status: row.status, contentVersion: row.content_version, alreadyExisted: false };
}

/**
 * The one entry point BOTH the admin action and the automatic pipeline
 * call. Steps:
 *   1. load deal + product/listing context
 *   2. ensure the deal is eligible/public (defaultSocialEligibilityPolicy)
 *   3. generate factual content (src/social/caption.ts, no AI)
 *   4. create social post candidate(s), one per requested platform
 *   5. avoid accidental duplicates (see loadExistingCandidates /
 *      social_posts_dedupe_idx in supabase/migrations/0013_social_post_queue.sql)
 *   6. return a structured result
 *
 * Two callers today:
 *   - src/lib/admin/social/actions.ts's generateSocialPostForDeal (wired to
 *     /admin/deals and /admin/social) — an admin's explicit choice,
 *     generationSource defaults to "manual".
 *   - src/social/automation/queue-service.ts — the automatic deal ->
 *     social queue pipeline (task: "Build the AUTOMATIC DEAL -> SOCIAL
 *     QUEUE pipeline"), which passes generationSource: "automated" and its
 *     own AUTO_SOCIAL_DEFAULT_PLATFORMS. This function itself does not know
 *     or care which caller it is — it stays the single, un-duplicated
 *     candidate-creation implementation either way (this task's own "do
 *     not create a second caption generator or duplicate social logic"
 *     requirement).
 */
export async function createSocialCandidatesForDeal(
  dealId: string,
  options: CreateSocialCandidatesOptions = {}
): Promise<CreateSocialCandidatesResult> {
  const platforms = options.platforms ?? DEFAULT_PLATFORMS;
  const eligibilityPolicy = options.eligibilityPolicy ?? defaultSocialEligibilityPolicy;
  const now = options.now ?? new Date();

  if (platforms.length === 0) {
    return { status: "error", message: "At least one platform is required." };
  }

  for (const platform of platforms) {
    if (!isSocialPlatform(platform)) {
      return { status: "error", message: `Unknown platform: ${platform}` };
    }
  }

  const context = await loadDealContext(dealId);

  if (!context) {
    return { status: "not_found" };
  }

  const verdict = eligibilityPolicy(
    {
      status: context.status,
      startsAt: context.starts_at,
      expiresAt: context.expires_at,
      score: toNumber(context.score),
    },
    now
  );

  if (!verdict.eligible) {
    return { status: "ineligible", reason: verdict.reason ?? "Deal is not eligible." };
  }

  const generationSource = options.generationSource ?? "manual";
  const created: CreatedSocialPostSummary[] = [];

  for (const platform of platforms) {
    const result = await createOneCandidate(
      dealId,
      platform,
      context,
      options.forceRegenerate ?? false,
      generationSource
    );

    if ("error" in result) {
      return { status: "error", message: result.error };
    }

    created.push(result);
  }

  return { status: "ok", created };
}
