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

import { PRODUCT_BLOCKING_SOCIAL_STATUSES } from "./candidate-decision";
import { CAPTION_VARIANT_COUNT, normalizeCaptionVariant } from "./caption";
import { defaultSocialEligibilityPolicy } from "./eligibility";
import { selectDealsForUniqueProductSocialQueue, type ProductQueueCandidate } from "./product-queue-selection";
import { createSocialCandidatesForDeal } from "./service";
import type { SocialPlatform } from "./types";

/** The channels this batch generator prepares queue items for (task section 5: "Prepare queue items for X, Threads"). */
export const SOCIAL_QUEUE_GENERATION_PLATFORMS: readonly SocialPlatform[] = ["x", "threads"];

interface ActiveDealCandidateRow {
  id: string;
  status: string;
  score: number | string;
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
    });
  }

  return candidates;
}

/**
 * Every canonical product that already has a social_posts row in a
 * "blocking" status (task sections 2/12): draft, pending_review, approved,
 * scheduled, publishing, published, or failed — reusing
 * PRODUCT_BLOCKING_SOCIAL_STATUSES verbatim from
 * src/social/candidate-decision.ts, the SAME set 0026's own partial unique
 * index enforces at the database layer, rather than risking two
 * independently-maintained status lists drifting apart. `rejected` and
 * `cancelled` are the only statuses NOT in that set — a rejected/cancelled
 * draft never blocks a fresh attempt for its product (task section 12: "A
 * rejected social draft MAY be regenerated... because it was never
 * published").
 *
 * Reads `social_posts.product_id` directly (0026_social_posts_product_uniqueness.sql
 * + createOneCandidate in src/social/service.ts, which populates it on
 * every new insert) rather than re-deriving it via the deal_id ->
 * deals.listing_id -> listings.product_id join on every call — a NULL
 * product_id (a manual post, or a pre-0026 row before its backfill runs)
 * is simply excluded, never treated as a false match.
 */
async function loadBlockedProductIds(): Promise<Set<string> | null> {
  const { data, error } = await supabaseAdmin
    .from("social_posts")
    .select("product_id")
    .not("product_id", "is", null)
    .in("status", PRODUCT_BLOCKING_SOCIAL_STATUSES as unknown as string[]);

  if (error) {
    console.error("[social-queue-generation] blocked-product lookup failed:", error.message);

    return null;
  }

  const blocked = new Set<string>();

  for (const row of (data ?? []) as Array<{ product_id: string | null }>) {
    if (row.product_id) {
      blocked.add(row.product_id);
    }
  }

  return blocked;
}

export interface GeneratedSocialQueueItem {
  dealId: string;
  productId: string;
}

export type GenerateUniqueProductSocialQueueResult =
  | {
      status: "ok";
      created: GeneratedSocialQueueItem[];
      /** How many additional eligible active deals existed but were skipped purely because their product was already used (either by this batch or by existing social history) — never because of an unrelated failure. */
      skippedForDuplicateProduct: number;
      requestedCount: number;
    }
  | { status: "error"; message: string };

/**
 * The one entry point the "Generate Social Posts" admin action calls (task
 * section 10). Steps:
 *   1. load every currently-active, policy-eligible deal, with its
 *      canonical product id (loadActiveDealCandidates)
 *   2. load every product id already blocked by existing social history
 *      (loadBlockedProductIds)
 *   3. select up to `requestedCount` deals, at most ONE per distinct
 *      product, highest-ranked first (selectDealsForUniqueProductSocialQueue
 *      — pure, unit-tested on its own)
 *   4. for each selected deal, create X + Threads candidates via the
 *      EXISTING createSocialCandidatesForDeal (src/social/service.ts),
 *      generationSource "manual", with a rotating caption variant so
 *      consecutive posts do not all share the same opening structure
 *      (task section 7) — product uniqueness (already guaranteed by step 3)
 *      always takes priority over template variety, exactly as the task
 *      requires.
 *
 * Processes selected deals SEQUENTIALLY (never in parallel) specifically so
 * a single "Generate Social Posts" click cannot race against itself. A
 * concurrent SECOND click cannot create a duplicate for the SAME deal id
 * (the existing `social_posts_dedupe_idx (deal_id, platform,
 * content_version)`, 0013_social_post_queue.sql) NOR for the same product
 * via two DIFFERENT deal ids, or even two DIFFERENT platforms of the SAME
 * deal (0026_social_posts_product_uniqueness.sql's
 * `social_posts_one_blocking_per_product_idx (product_id)`, once applied —
 * GLOBAL across every platform, never scoped to (product_id, platform):
 * the uniqueness rule is "one blocking post per product, full stop," not
 * "one per product per channel") — both are real database-level unique
 * constraints, not merely this function's own pre-check. When the second,
 * losing insert hits either constraint, createSocialCandidatesForDeal
 * (src/social/service.ts) catches the unique-violation and returns the
 * ALREADY-EXISTING row as `alreadyExisted: true` rather than surfacing a
 * database error — so a genuine race here degrades to "already queued,"
 * never a 500.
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

  const blockedProductIds = await loadBlockedProductIds();

  if (blockedProductIds === null) {
    return { status: "error", message: "Could not check existing social history right now." };
  }

  const { selected, skippedForDuplicateProduct } = selectDealsForUniqueProductSocialQueue(
    candidates,
    blockedProductIds,
    requestedCount
  );

  const created: GeneratedSocialQueueItem[] = [];

  for (const [index, candidate] of selected.entries()) {
    const result = await createSocialCandidatesForDeal(candidate.dealId, {
      platforms: SOCIAL_QUEUE_GENERATION_PLATFORMS,
      generationSource: "manual",
      captionVariant: normalizeCaptionVariant(index % CAPTION_VARIANT_COUNT),
      now,
    });

    if (result.status === "ok") {
      created.push({ dealId: candidate.dealId, productId: candidate.productId });
    }
    // "ineligible"/"not_found"/"error" for one candidate is a normal race
    // (the deal changed between selection and now) or a per-deal data
    // issue — never aborts the rest of the batch, matching this task's own
    // "6 created, 4 skipped" partial-success framing rather than an
    // all-or-nothing transaction.
  }

  return { status: "ok", created, skippedForDuplicateProduct, requestedCount };
}
