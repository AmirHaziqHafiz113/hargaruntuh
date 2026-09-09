/**
 * Social Publishing Queue — "Generate Social Posts" batch entry point.
 *
 * Server-only orchestration ONLY: it loads candidate data, decides WHICH
 * deals to use (via the pure src/social/product-queue-selection.ts), and
 * then delegates every actual candidate creation to the EXISTING
 * createSocialCandidatesForDeal (src/social/service.ts) — the exact same
 * eligibility check, caption generator, image resolution, insert, and
 * (deal_id, platform, content_version) idempotency guard the manual
 * "Generate Social Post" action and the automatic pipeline already use.
 * This file adds exactly one new capability neither of those had: hard
 * canonical-PRODUCT uniqueness across a whole generation batch.
 *
 * Deliberately does NOT touch src/social/automation/queue-service.ts (the
 * automatic deal-activation pipeline) — that remains untouched scheduler
 * architecture. This is a separate, admin-triggered, always-manual
 * (`generationSource: "manual"`) action.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { CAPTION_VARIANT_COUNT, normalizeCaptionVariant } from "./caption";
import { defaultSocialEligibilityPolicy } from "./eligibility";
import { selectDealsForUniqueProductSocialQueue, type ProductQueueCandidate } from "./product-queue-selection";
import { evaluateSaleEventEligibility, summarizeProductSaleHistory, type SocialPostHistoryRow } from "./sale-event";
import { createSocialCandidatesForDeal, IMAGE_MISSING_REASON } from "./service";
import type { SocialPlatform } from "./types";

/** The channels this batch generator prepares queue items for (task section 5: "Prepare queue items for X, Threads"). */
export const SOCIAL_QUEUE_GENERATION_PLATFORMS: readonly SocialPlatform[] = ["x", "threads"];

interface ActiveDealCandidateRow {
  id: string;
  status: string;
  score: number | string;
  current_price: number | string;
  discount_percent: number | string | null;
  savings_amount: number | string | null;
  starts_at: string;
  expires_at: string | null;
  listing: { product_id: string } | null;
}

function toNumber(value: number | string): number {
  return Number(value);
}

function toNullableNumber(value: number | string | null): number | null {
  if (value === null) {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Every currently ACTIVE deal, with just enough to rank and to know its
 * canonical product — `defaultSocialEligibilityPolicy` (the SAME policy
 * src/social/service.ts already applies per-deal) is reapplied here in
 * application code rather than duplicated as a second raw SQL time-window
 * predicate, so this can never drift out of sync with what
 * createSocialCandidatesForDeal will itself accept a moment later. Uses
 * `supabaseAdmin` (this is an admin-only feature) — `.eq("status","active")`
 * narrows the read; the starts_at/expires_at half of "currently live" is
 * evaluated in JS via the shared policy, exactly like the public RLS
 * policy's own predicate does at the database layer for public reads.
 */
async function loadActiveDealCandidates(now: Date): Promise<ProductQueueCandidate[] | null> {
  const { data, error } = await supabaseAdmin
    .from("deals")
    .select(
      `
        id,
        status,
        score,
        current_price,
        discount_percent,
        savings_amount,
        starts_at,
        expires_at,
        listing:listings!inner ( product_id )
      `
    )
    .eq("status", "active");

  if (error) {
    console.error("[social-queue-generation] active deal candidate load failed:", error.message);

    return null;
  }

  const rows = (data ?? []) as unknown as ActiveDealCandidateRow[];
  const candidates: ProductQueueCandidate[] = [];

  for (const row of rows) {
    if (!row.listing) {
      continue;
    }

    const verdict = defaultSocialEligibilityPolicy(
      { status: row.status as never, startsAt: row.starts_at, expiresAt: row.expires_at, score: toNumber(row.score) },
      now
    );

    if (!verdict.eligible) {
      continue;
    }

    candidates.push({
      dealId: row.id,
      productId: row.listing.product_id,
      score: toNumber(row.score),
      discountPercent: toNullableNumber(row.discount_percent),
      savingsAmount: toNullableNumber(row.savings_amount),
      currentPrice: toNumber(row.current_price),
    });
  }

  return candidates;
}

interface SocialPostHistoryQueryRow {
  product_id: string | null;
  deal_id: string | null;
  campaign_id: string | null;
  status: string;
  source_current_price: number | string | null;
  published_at: string | null;
}

/**
 * Every social_posts row that has a resolved product_id — the raw material
 * src/social/sale-event.ts's summarizeProductSaleHistory reduces into one
 * eligibility summary per product (task 13, section 6). Replaces this
 * file's earlier `loadBlockedProductIds` (a simple "already used, forever"
 * Set) now that a product may legitimately have MULTIPLE sale events over
 * time — the raw history, not just a blocked/not-blocked flag, is what the
 * cooldown/materially-cheaper eligibility rule needs to evaluate.
 *
 * Reads `social_posts.product_id` directly (0026_social_posts_product_uniqueness.sql
 * + createOneCandidate in src/social/service.ts, which populates it on
 * every new insert) rather than re-deriving it via the deal_id ->
 * deals.listing_id -> listings.product_id join on every call — a NULL
 * product_id (a manual post, or a pre-0026 row before its backfill runs)
 * is simply excluded, never treated as a false match.
 */
async function loadProductSaleHistoryRows(): Promise<SocialPostHistoryRow[] | null> {
  const { data, error } = await supabaseAdmin
    .from("social_posts")
    .select("product_id, deal_id, campaign_id, status, source_current_price, published_at")
    .not("product_id", "is", null);

  if (error) {
    console.error("[social-queue-generation] social post history lookup failed:", error.message);

    return null;
  }

  const rows: SocialPostHistoryRow[] = [];

  for (const row of (data ?? []) as SocialPostHistoryQueryRow[]) {
    if (!row.product_id) {
      continue;
    }

    rows.push({
      productId: row.product_id,
      dealId: row.deal_id,
      campaignId: row.campaign_id,
      status: row.status,
      sourceCurrentPrice: toNullableNumber(row.source_current_price),
      publishedAt: row.published_at,
    });
  }

  return rows;
}

export interface GeneratedSocialQueueItem {
  dealId: string;
  productId: string;
}

export type GenerateUniqueProductSocialQueueResult =
  | {
      status: "ok";
      created: GeneratedSocialQueueItem[];
      /** How many additional eligible active deals existed but were skipped purely because their product was already selected earlier IN THIS SAME BATCH (task section 2: one campaign per product per call) — never because of an unrelated failure. Cross-call/sale-event blocking is reported separately, via skippedForIneligibleSaleEvent. */
      skippedForDuplicateProduct: number;
      /** How many otherwise-eligible active deals were skipped because their product's sale-event eligibility check (src/social/sale-event.ts's evaluateSaleEventEligibility — task section 6: a campaign already in progress, or the 7-day cooldown / materially-cheaper-price rule not yet satisfied) said "not yet". */
      skippedForIneligibleSaleEvent: number;
      /** How many SELECTED products (task section 4: "do not block generation of other eligible products" — this never prevents a later, different product from being selected/created in the same call) were skipped because no usable product/listing image exists yet (src/social/service.ts's IMAGE_MISSING_REASON) — reported distinctly from a duplicate-product skip so an admin can tell "go fix this product's image" apart from "nothing left to pick". */
      skippedForMissingImage: number;
      requestedCount: number;
    }
  | { status: "error"; message: string };

/**
 * The one entry point the "Generate Social Posts" admin action calls (task
 * 13, section 2: "Generate 5 Social Posts = 5 unique PRODUCT CAMPAIGNS").
 * Steps:
 *   1. load every currently-active, policy-eligible deal, with its
 *      canonical product id and current price (loadActiveDealCandidates)
 *   2. load every existing social_posts row with a resolved product_id
 *      (loadProductSaleHistoryRows) and reduce it to one sale-event summary
 *      per product (src/social/sale-event.ts's summarizeProductSaleHistory)
 *   3. filter out any candidate whose product is not yet eligible for a NEW
 *      sale event (evaluateSaleEventEligibility — a campaign already in
 *      progress, or the 7-day cooldown / >=10% materially-cheaper-price
 *      rule not yet satisfied); DeepSeek/Tavily are never called for this —
 *      every input is an already-stored fact (task section 12)
 *   4. select up to `requestedCount` of the remaining, eligible deals, at
 *      most ONE per distinct product, highest-ranked first
 *      (selectDealsForUniqueProductSocialQueue — pure, unit-tested on its
 *      own; its own blocked-product-id parameter is now always an empty
 *      Set, since eligibility filtering already happened in step 3)
 *   5. for each selected deal, create ONE CAMPAIGN — a delivery row for
 *      EVERY currently supported platform (SOCIAL_QUEUE_GENERATION_PLATFORMS)
 *      sharing one campaign_id/sale_event_key — via the EXISTING
 *      createSocialCandidatesForDeal (src/social/service.ts),
 *      generationSource "manual", with a rotating caption variant so
 *      consecutive campaigns do not all share the same opening structure
 *      (task section 7 of the original queue task) — product/sale-event
 *      uniqueness (already guaranteed by steps 3/4) always takes priority
 *      over template variety, exactly as the task requires.
 *
 * Processes selected deals SEQUENTIALLY (never in parallel) specifically so
 * a single "Generate Social Posts" click cannot race against itself. A
 * concurrent SECOND click cannot create a duplicate campaign for the SAME
 * sale event (the existing `social_posts_dedupe_idx (deal_id, platform,
 * content_version)`, 0013_social_post_queue.sql, NOR
 * 0026_social_posts_product_uniqueness.sql's
 * `social_posts_one_blocking_per_sale_event_platform_idx
 * (sale_event_key, platform)` — the SAME sale event can never get two
 * blocking delivery rows on the SAME platform, task section 10/K) — both
 * are real database-level unique constraints, not merely this function's
 * own pre-check. When the second, losing insert hits either constraint,
 * createSocialCandidatesForDeal (src/social/service.ts) catches the
 * unique-violation and returns the ALREADY-EXISTING row as
 * `alreadyExisted: true` rather than surfacing a database error — so a
 * genuine race here degrades to "already queued," never a 500.
 */
export async function generateUniqueProductSocialQueue(
  requestedCount: number,
  now: Date = new Date()
): Promise<GenerateUniqueProductSocialQueueResult> {
  if (!Number.isInteger(requestedCount) || requestedCount <= 0) {
    return { status: "error", message: "Choose how many social posts to generate." };
  }

  const candidates = await loadActiveDealCandidates(now);

  if (candidates === null) {
    return { status: "error", message: "Could not load active deals right now." };
  }

  const historyRows = await loadProductSaleHistoryRows();

  if (historyRows === null) {
    return { status: "error", message: "Could not check existing social history right now." };
  }

  const saleHistoryByProduct = summarizeProductSaleHistory(historyRows);
  const eligibleCandidates: ProductQueueCandidate[] = [];
  let skippedForIneligibleSaleEvent = 0;

  for (const candidate of candidates) {
    const history = saleHistoryByProduct.get(candidate.productId) ?? { hasBlockingCampaign: false, lastPublishedCampaign: null };
    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: history.hasBlockingCampaign,
      lastPublishedCampaign: history.lastPublishedCampaign,
      candidateDealId: candidate.dealId,
      candidatePrice: candidate.currentPrice,
      now,
    });

    if (verdict.eligible) {
      eligibleCandidates.push(candidate);
    } else {
      skippedForIneligibleSaleEvent += 1;
    }
  }

  const { selected, skippedForDuplicateProduct } = selectDealsForUniqueProductSocialQueue(
    eligibleCandidates,
    new Set(),
    requestedCount
  );

  const created: GeneratedSocialQueueItem[] = [];
  let skippedForMissingImage = 0;

  for (const [index, candidate] of selected.entries()) {
    const result = await createSocialCandidatesForDeal(candidate.dealId, {
      platforms: SOCIAL_QUEUE_GENERATION_PLATFORMS,
      generationSource: "manual",
      captionVariant: normalizeCaptionVariant(index % CAPTION_VARIANT_COUNT),
      now,
    });

    if (result.status === "ok") {
      created.push({ dealId: candidate.dealId, productId: candidate.productId });
    } else if (result.status === "ineligible" && result.reason === IMAGE_MISSING_REASON) {
      // Task section 4: never silently created as text-only, and never
      // blocks any OTHER selected product in this same batch — the loop
      // simply continues to the next candidate.
      skippedForMissingImage += 1;
    }
    // Any other "ineligible"/"not_found"/"error" is a normal race (the
    // deal changed between selection and now) or a per-deal data issue —
    // never aborts the rest of the batch, matching this task's own "6
    // created, 4 skipped" partial-success framing rather than an
    // all-or-nothing transaction.
  }

  return { status: "ok", created, skippedForDuplicateProduct, skippedForIneligibleSaleEvent, skippedForMissingImage, requestedCount };
}
