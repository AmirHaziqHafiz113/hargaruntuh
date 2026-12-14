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
import { resolveSocialImageCandidates } from "./media";
import { buildSaleEventKey } from "./sale-event";
import { isSocialPlatform, type SocialGenerationSource, type SocialPlatform } from "./types";

const DEFAULT_PLATFORMS: readonly SocialPlatform[] = ["facebook"];

/**
 * Product-image requirement (task: "Every social post should contain...
 * product image... Do not create a normal automatic social post as
 * text-only when a usable product image exists" — read together with
 * section 4's "if no usable image exists, do NOT silently publish a
 * text-only automatic post; mark it Image missing / Not ready"). A stable
 * reason string, checked by src/social/queue-generation.ts to report a
 * missing-image skip distinctly from a duplicate-product skip, and shown
 * verbatim to an admin via the existing generateSocialPostForDeal action's
 * ineligible -> error-message mapping (src/lib/admin/social/actions.ts) —
 * no new status value, no new UI component, reusing the existing
 * "ineligible" result shape this function already had.
 */
export const IMAGE_MISSING_REASON = "Not ready: product image required. No canonical product or listing image is available yet.";

/**
 * Stage 12 hook: lets the marketing engine supply the caption (and its decision record) for each platform instead of
 * the generic template. Called once per platform AFTER the campaign id is known, because the destination URL carries
 * it. Returning null means "do not create this platform's post" (e.g. its copy failed claim validation).
 */
export interface MarketingCopyResult {
  caption: string;
  record: Record<string, unknown>;
  angle: string;
  score: number;
  variant: string;
}

export type MarketingCopyProvider = (platform: SocialPlatform, destinationUrl: string, campaignId: string) => Promise<MarketingCopyResult | null>;

export interface CreateSocialCandidatesOptions {
  /** Engine-supplied captions (Stage 12). Omitted by every pre-existing caller, which keeps the original generic captions. */
  marketingCopy?: MarketingCopyProvider;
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
  | { status: "ok"; created: CreatedSocialPostSummary[]; /** Platforms the marketing copy provider declined (Stage 12 only). */ skipped?: Array<{ platform: SocialPlatform; reason: string }> }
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
    id: string;
    image_url: string | null;
    marketplace: { name: string } | null;
    product:
      | {
          id: string;
          name: string;
          slug: string | null;
          image_url: string | null;
          /** EVERY listing belonging to this product (task section 1's fallback tier 3: "another valid listing image fallback") — never just the one listing this deal happens to be on. */
          listings: Array<{ id: string; image_url: string | null }>;
        }
      | null;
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
          id,
          image_url,
          marketplace:marketplaces!inner ( name ),
          product:products!inner ( id, name, slug, image_url, listings ( id, image_url ) )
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

/** Postgres' unique-violation SQLSTATE — used to recognize a collision on 0026_social_posts_product_uniqueness.sql's `(sale_event_key, platform)` partial unique index (or, in principle, the pre-existing `social_posts_dedupe_idx`) without guessing from an error message string. */
const UNIQUE_VIOLATION_SQLSTATE = "23505";

/**
 * Every existing platform-delivery row for this exact DEAL (any platform)
 * — used ONLY to find a campaign_id already assigned by an earlier call for
 * the SAME deal (e.g. an admin created the X delivery first, and is now
 * adding Threads to the same campaign), so every delivery of one campaign
 * shares the same campaign_id (task section 1). Returns null when this
 * deal has no rows yet at all — the caller then mints a fresh campaign_id.
 */
async function loadExistingCampaignIdForDeal(dealId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from("social_posts")
    .select("campaign_id")
    .eq("deal_id", dealId)
    .not("campaign_id", "is", null)
    .limit(1)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return (data as { campaign_id: string | null }).campaign_id;
}

/**
 * The blocking row (if any) that already claims this exact sale event on
 * this exact platform — 0026_social_posts_product_uniqueness.sql's
 * `(sale_event_key, platform)` partial unique index, unlike this file's
 * previous product-global version, is ALREADY platform-scoped, so this
 * lookup can simply match on both. Consulted ONLY after an insert has
 * already lost a race to it (see the unique-violation handling in
 * createOneCandidate below). Reusing PRODUCT_BLOCKING_SOCIAL_STATUSES here
 * keeps this in sync with exactly what 0026's own partial unique index
 * enforces at the database layer.
 */
async function findBlockingPostForSaleEvent(saleEventKey: string, platform: SocialPlatform): Promise<ExistingCandidateRow | null> {
  const { data, error } = await supabaseAdmin
    .from("social_posts")
    .select("id, status, content_version")
    .eq("sale_event_key", saleEventKey)
    .eq("platform", platform)
    .in("status", PRODUCT_BLOCKING_SOCIAL_STATUSES as unknown as string[])
    .limit(1)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return data as ExistingCandidateRow;
}

async function createOneCandidate(
  dealId: string,
  platform: SocialPlatform,
  context: DealContextRow,
  forceRegenerate: boolean,
  generationSource: SocialGenerationSource,
  captionVariant: number,
  imageUrl: string | null,
  campaignId: string,
  saleEventKey: string,
  marketingCopy?: MarketingCopyProvider
): Promise<CreatedSocialPostSummary | { error: string } | { skipped: string }> {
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

  // Affiliate Click Analytics (task section 5): every generated campaign
  // link carries its own platform as `src` and the shared campaign_id as
  // `campaign` — src/lib/go/build-go-href.ts's own forwarding on the
  // product page is what actually carries this through to the eventual
  // /go click; sanitizeSource (src/lib/go/sanitize.ts) is the one place
  // that validates/allowlists it, never here.
  const destinationUrl = buildSocialDestinationUrl(product.slug, { src: platform, campaign: campaignId });
  const referencePrice = toNullableNumber(context.reference_price);
  const currentPrice = toNumber(context.current_price);

  let caption = generateCaption(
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
  let marketingColumns: Record<string, unknown> = {};

  if (marketingCopy) {
    const copy = await marketingCopy(platform, destinationUrl, campaignId);

    if (!copy) {
      return { skipped: "Marketing copy was not publishable (claim validation failed)." };
    }

    caption = copy.caption;
    marketingColumns = { marketing: copy.record, marketing_angle: copy.angle, marketing_score: copy.score, marketing_variant: copy.variant };
  }

  // `imageUrl` is resolved ONCE by the caller (createSocialCandidatesForDeal,
  // via resolveSocialImageCandidates) — the same image applies to every
  // platform's row for this one product/deal (task section 6: "The image
  // comes from that same canonical product"), never re-resolved per
  // platform here.
  //
  // Social Publishing Queue: the canonical product this deal belongs to,
  // obtained ONCE here from the already-loaded deal/listing/product chain
  // and included on every insert this function makes — the one place a
  // social_posts row's product_id is ever set (0026_social_posts_product_uniqueness.sql).
  // Every caller (the single-deal admin action, the automatic pipeline, and
  // src/social/queue-generation.ts's batch generator) goes through this
  // exact function, so there is no second insert path that could omit it.
  const productId = product.id;

  const baseRow = {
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
    campaign_id: campaignId,
    sale_event_key: saleEventKey,
  };

  let { data, error } = await supabaseAdmin.from("social_posts").insert({ ...baseRow, ...marketingColumns }).select("id, status, content_version").single();

  // Migration 0034 not applied yet: the marketing columns do not exist. Keep the post (caption already validated)
  // and simply store it without the decision record, rather than losing it.
  if (error && Object.keys(marketingColumns).length > 0 && /marketing/i.test(error.message ?? "")) {
    ({ data, error } = await supabaseAdmin.from("social_posts").insert(baseRow).select("id, status, content_version").single());
  }

  if (error) {
    // Social Publishing Queue race handling: two concurrent requests can
    // both pass the loadExistingCandidates/decideSocialCandidateAction
    // check above (a classic TOCTOU window) and both attempt to insert —
    // 0026's own `social_posts_one_blocking_per_sale_event_platform_idx
    // (sale_event_key, platform)` partial unique index is what actually
    // decides the race at the database layer, rejecting the SECOND insert
    // for the SAME sale event on the SAME platform (task section 10/K).
    // Rather than surfacing that as a generic failure (a 500 the admin
    // would see as "something went wrong"), the loser looks up whichever
    // row WON the race for this exact (sale_event_key, platform) pair and
    // returns it exactly like the "reuse" branch above — the same safe,
    // idempotent shape a caller already knows how to handle. Never thrown,
    // never a 500.
    if (error.code === UNIQUE_VIOLATION_SQLSTATE) {
      const blocking = await findBlockingPostForSaleEvent(saleEventKey, platform);

      if (blocking) {
        return { id: blocking.id, platform, status: blocking.status, contentVersion: blocking.content_version, alreadyExisted: true };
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

  // Product-image requirement (task section 1/4) — resolved ONCE for the
  // whole call, before touching any platform: the image is a property of
  // the canonical PRODUCT, not of an individual platform row, so every
  // platform this call creates shares the exact same resolved URL (task
  // section 6). Priority: canonical product image -> the deal's own
  // listing image -> every other listing's image, deterministically
  // ordered (listingId ascending, matching selectProductImageCandidates'
  // own tiebreak convention in src/lib/products/selection.ts).
  const listing = context.listing;
  const product = listing?.product;
  const otherListingImageUrls = product
    ? product.listings
        .filter((candidate) => candidate.id !== listing?.id)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((candidate) => candidate.image_url)
    : [];
  const imageCandidates = resolveSocialImageCandidates(
    product?.image_url ?? null,
    listing?.image_url ?? null,
    otherListingImageUrls
  );

  if (imageCandidates.length === 0) {
    // Never a silent text-only automatic post — this deal simply is not
    // ready yet. The product remains fully eligible for a LATER generation
    // call once an image exists (no blocking row was ever created), and
    // src/social/queue-generation.ts's batch generator treats this as a
    // normal, reportable skip that never blocks any OTHER eligible product
    // in the same batch (task section 4's own "do not block generation of
    // other eligible products").
    return { status: "ineligible", reason: IMAGE_MISSING_REASON };
  }

  const imageUrl = imageCandidates[0];

  if (!product) {
    // A listing image could exist even without a resolved product (the
    // image-candidate check above only requires SOME image, not a product)
    // — but a social post always needs the canonical product (for its id,
    // slug, and destination URL), so this is checked explicitly here
    // before computing the campaign/sale-event identity below, matching
    // the same "chain did not resolve" error createOneCandidate itself
    // already returns once it reaches its own listing/product check.
    return { status: "error", message: "Deal's listing/product chain did not resolve." };
  }

  const generationSource = options.generationSource ?? "manual";
  const captionVariant = options.captionVariant ?? 0;
  const created: CreatedSocialPostSummary[] = [];
  const skipped: Array<{ platform: SocialPlatform; reason: string }> = [];

  // Campaign model ("ONE PRODUCT + ONE SALE EVENT = ONE SOCIAL CAMPAIGN",
  // task section 1): every platform row this call creates shares the same
  // campaignId/saleEventKey, computed ONCE here rather than per platform.
  // campaignId is reused across separate calls for the SAME deal (e.g. an
  // admin adding a Threads delivery to a deal that already has an X one)
  // via loadExistingCampaignIdForDeal; otherwise a fresh one is minted.
  const currentPriceForSaleEvent = toNumber(context.current_price);
  const existingCampaignId = await loadExistingCampaignIdForDeal(dealId);
  const campaignId = existingCampaignId ?? crypto.randomUUID();
  const saleEventKey = buildSaleEventKey(product.id, dealId, currentPriceForSaleEvent);

  for (const platform of platforms) {
    const result = await createOneCandidate(
      dealId,
      platform,
      context,
      options.forceRegenerate ?? false,
      generationSource,
      captionVariant,
      imageUrl,
      campaignId,
      saleEventKey,
      options.marketingCopy
    );

    if ("error" in result) {
      return { status: "error", message: result.error };
    }

    if ("skipped" in result) {
      skipped.push({ platform, reason: result.skipped });
      continue;
    }

    created.push(result);
  }

  return skipped.length > 0 ? { status: "ok", created, skipped } : { status: "ok", created };
}
