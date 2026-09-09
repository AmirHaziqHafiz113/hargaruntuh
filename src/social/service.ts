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
import {
  decideSocialCandidateAction,
  PRODUCT_BLOCKING_SOCIAL_STATUSES,
  type ExistingCandidateSummary,
} from "./candidate-decision";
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
  /**
   * Social Publishing Queue (task section 7: "rotate templates
   * deterministically") — selects which of caption.ts's
   * CAPTION_VARIANT_COUNT deterministic opening frames to use. Defaults to
   * 0, generateCaption's own default and the ORIGINAL, only-ever-existing
   * behaviour — every pre-existing caller (the single-deal admin action,
   * the automatic pipeline) leaves this unset and is unaffected. Only
   * src/social/queue-generation.ts's batch generator passes an explicit,
   * rotating value.
   */
  captionVariant?: number;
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
    product: { id: string; name: string; slug: string | null; image_url: string | null } | null;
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
          product:products!inner ( id, name, slug, image_url )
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

/** Postgres' unique-violation SQLSTATE — used to recognize a collision on 0026_social_posts_product_uniqueness.sql's GLOBAL `product_id` partial unique index (or, in principle, the pre-existing `social_posts_dedupe_idx`) without guessing from an error message string. */
const UNIQUE_VIOLATION_SQLSTATE = "23505";

/**
 * The blocking row (if any) that already claims this product — GLOBALLY,
 * across every platform, never scoped to the platform this particular
 * insert attempt was for. The user's own rule is explicit: "EVERY SOCIAL
 * POST MUST USE A DIFFERENT CANONICAL PRODUCT" — once Product A has a
 * blocking post on ANY channel (X, Threads, or any future one), it may
 * never be automatically selected for another, on that same channel OR a
 * different one. Consulted ONLY after an insert has already lost a race to
 * it (see the unique-violation handling in createOneCandidate below).
 * Reusing PRODUCT_BLOCKING_SOCIAL_STATUSES here, not ACTIVE_CANDIDATE_STATUSES,
 * keeps this in sync with exactly what 0026's own partial unique index
 * enforces at the database layer.
 */
interface BlockingProductRow extends ExistingCandidateRow {
  /** The blocking row's OWN actual platform — may differ from whichever platform THIS insert attempt was for (that is the entire point of a GLOBAL, cross-platform constraint). Never assumed to match the caller's requested platform. */
  platform: string;
}

async function findBlockingPostForProduct(productId: string): Promise<BlockingProductRow | null> {
  const { data, error } = await supabaseAdmin
    .from("social_posts")
    .select("id, status, content_version, platform")
    .eq("product_id", productId)
    .in("status", PRODUCT_BLOCKING_SOCIAL_STATUSES as unknown as string[])
    .limit(1)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return data as BlockingProductRow;
}

async function createOneCandidate(
  dealId: string,
  platform: SocialPlatform,
  context: DealContextRow,
  forceRegenerate: boolean,
  generationSource: SocialGenerationSource,
  captionVariant: number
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
    platform,
    captionVariant
  );

  const imageUrl = resolveSocialImageUrl(listing.image_url, product.image_url);
  // Social Publishing Queue: the canonical product this deal belongs to,
  // obtained ONCE here from the already-loaded deal/listing/product chain
  // and included on every insert this function makes — the one place a
  // social_posts row's product_id is ever set (0026_social_posts_product_uniqueness.sql).
  // Every caller (the single-deal admin action, the automatic pipeline, and
  // src/social/queue-generation.ts's batch generator) goes through this
  // exact function, so there is no second insert path that could omit it.
  const productId = product.id;

  const { data, error } = await supabaseAdmin
    .from("social_posts")
    .insert({
      deal_id: dealId,
      product_id: productId,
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
    // Social Publishing Queue race handling: two concurrent requests can
    // both pass the loadExistingCandidates/decideSocialCandidateAction
    // check above (a classic TOCTOU window) and both attempt to insert —
    // 0026's own `social_posts_one_blocking_per_product_idx (product_id)`
    // partial unique index (GLOBAL across every platform — see
    // findBlockingPostForProduct's own doc) is what actually decides the
    // race at the database layer, rejecting the SECOND insert, even when
    // the two attempts were for two DIFFERENT platforms of the same
    // product. Rather than surfacing that as a generic failure (a 500 the
    // admin would see as "something went wrong"), the loser looks up
    // whichever row WON the race and returns it exactly like the
    // "reuse" branch above — the same safe, idempotent shape a caller
    // already knows how to handle. Never thrown, never a 500.
    if (error.code === UNIQUE_VIOLATION_SQLSTATE) {
      const blocking = await findBlockingPostForProduct(productId);

      if (blocking) {
        // The winning row's OWN platform — may differ from `platform`
        // (the one THIS losing attempt was for): the whole point of a
        // global, cross-platform constraint is that Product A's one
        // blocking post might be on X while this attempt was for Threads.
        const blockingPlatform = isSocialPlatform(blocking.platform) ? blocking.platform : platform;

        return { id: blocking.id, platform: blockingPlatform, status: blocking.status, contentVersion: blocking.content_version, alreadyExisted: true };
      }
    }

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
  const captionVariant = options.captionVariant ?? 0;
  const created: CreatedSocialPostSummary[] = [];

  for (const platform of platforms) {
    const result = await createOneCandidate(
      dealId,
      platform,
      context,
      options.forceRegenerate ?? false,
      generationSource,
      captionVariant
    );

    if ("error" in result) {
      return { status: "error", message: result.error };
    }

    created.push(result);
  }

  return { status: "ok", created };
}
