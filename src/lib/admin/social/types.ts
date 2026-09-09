/**
 * View models for /admin/social. Pure types only — no database, no network.
 * Reuses SocialPlatform/SocialPostStatus/SocialAdminAction from the social
 * engine's own type modules (src/social/types.ts, src/social/lifecycle.ts —
 * both explicitly documented as safe to import anywhere) rather than
 * redeclaring the same unions, mirroring the exact split already established
 * by src/lib/admin/deals/types.ts.
 */

import type { SocialAdminAction } from "@/social/lifecycle";
import type { SocialGenerationSource, SocialPlatform, SocialPostStatus } from "@/social/types";

export const ADMIN_SOCIAL_STATUS_FILTERS = [
  "all",
  "draft",
  "pending_review",
  "approved",
  "scheduled",
  "publishing",
  "published",
  "rejected",
  "cancelled",
  "failed",
] as const;
export type AdminSocialStatusFilter = (typeof ADMIN_SOCIAL_STATUS_FILTERS)[number];

export const ADMIN_SOCIAL_PLATFORM_FILTERS = ["all", "facebook", "instagram", "tiktok", "telegram", "x", "threads"] as const;
export type AdminSocialPlatformFilter = (typeof ADMIN_SOCIAL_PLATFORM_FILTERS)[number];

/** Task section 8: "Allow filter: Generation Source: automated | manual." Matches supabase/migrations/0016_social_automation.sql's generation_source column. */
export const ADMIN_SOCIAL_GENERATION_SOURCE_FILTERS = ["all", "manual", "automated"] as const;
export type AdminSocialGenerationSourceFilter = (typeof ADMIN_SOCIAL_GENERATION_SOURCE_FILTERS)[number];

/**
 * "failed" and "publishing" (task section 14's other two suggested
 * filters) are already the existing `status` filter's own values — this
 * is the one genuinely NEW filter dimension: a `failed` row with a
 * publish_next_attempt_at set (an automatic retry is still scheduled) vs.
 * one without (non-retryable, or its attempt cap was reached — see
 * src/social/publishing/retry-policy.ts). Meaningless combined with a
 * status other than "failed"; queries.ts applies it as a plain column
 * filter regardless, since an admin who selects it without also filtering
 * status="failed" simply gets zero rows outside "failed" anyway (nothing
 * else ever has publish_next_attempt_at set).
 */
export const ADMIN_SOCIAL_RETRY_FILTERS = ["all", "retry_pending"] as const;
export type AdminSocialRetryFilter = (typeof ADMIN_SOCIAL_RETRY_FILTERS)[number];

/**
 * "product-name" is deliberately NOT offered: sorting the top-level
 * `social_posts` rows by a NESTED `product.name` column hits the same
 * PostgREST limitation src/lib/deals/public-deals.ts already documented and
 * verified — ordering an embedded relation reorders rows WITHIN that
 * relation, not the parent rows. This task's own "product name if cleanly
 * supported" gives explicit permission to omit it rather than ship a sort
 * that silently does nothing.
 */
export const ADMIN_SOCIAL_SORT_MODES = ["newest", "oldest", "scheduled-soonest", "status"] as const;
export type AdminSocialSort = (typeof ADMIN_SOCIAL_SORT_MODES)[number];
export const DEFAULT_ADMIN_SOCIAL_SORT: AdminSocialSort = "newest";

export const ADMIN_SOCIAL_PAGE_SIZE = 25;
export const ADMIN_SOCIAL_PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export interface AdminSocialFilters {
  /** Trimmed, whitespace-collapsed, length-capped. Matches product title, caption, or marketplace name — see queries.ts's bounded-candidate search. */
  query: string;
  status: AdminSocialStatusFilter;
  platform: AdminSocialPlatformFilter;
  generationSource: AdminSocialGenerationSourceFilter;
  retry: AdminSocialRetryFilter;
  marketplaceSlug?: string;
  /**
   * Not exposed in the filter form UI — set only via `?dealId=` from the
   * /admin/deals "View Social Posts" link (same "unlisted param" precedent as
   * src/lib/admin/imports/filters.ts's `errorPage`).
   */
  dealId?: string;
  sort: AdminSocialSort;
  page: number;
  /** One of ADMIN_SOCIAL_PAGE_SIZE_OPTIONS. */
  pageSize: number;
}

export interface AdminSocialPostRow {
  id: string;
  /** Null for an admin-authored manual post with no deal reference (task's own "Create Manual Post" feature). */
  dealId: string | null;
  /** Groups every platform-delivery row created together for ONE product's ONE sale event (task 13's campaign model — src/social/service.ts assigns this once per createSocialCandidatesForDeal call). Null for a pre-campaign-model row or a manual post — such a row is simply not grouped into any campaign card. */
  campaignId: string | null;
  platform: string;
  status: SocialPostStatus;
  caption: string;
  destinationUrl: string | null;
  imageUrl: string | null;
  /** The deal's price snapshot at the moment this row's caption was generated (social_posts.source_current_price/source_reference_price — 0016_social_automation.sql). Shown on the campaign card's "Price / Savings" (task 13, section 3); every platform row of one campaign shares the same snapshot. */
  currentPrice: number | null;
  referencePrice: number | null;
  scheduledAt: string | null;
  publishedAt: string | null;
  contentVersion: number;
  generationSource: SocialGenerationSource;
  createdAt: string;
  updatedAt: string;
  /** All four of these are null together for a manual post (no deal to derive them from) — see dealId's own doc. */
  productSlug: string | null;
  productName: string | null;
  marketplaceName: string | null;
  marketplaceSlug: string | null;
  dealScore: number | null;
  dealStatus: string | null;
  /** Publish attempts made so far — src/social/publishing/*. Reuses `social_posts.attempt_count` (0002). */
  attemptCount: number;
  /** When an automatic retry is next due, if one is scheduled — null means no automatic retry is pending (non-retryable failure, or the attempt cap was reached). */
  publishNextAttemptAt: string | null;
  /** Non-null only while status is `publishing` — when this is older than src/social/publishing/config.ts's STALE_PUBLISHING_THRESHOLD_MINUTES, `isStalePublishing` below is true. */
  publishingStartedAt: string | null;
  /** True when this row's own `publishing` claim looks stuck (task section 14's "publishing/stuck indicator") — computed server-side in queries.ts against the query's own clock read, never derived client-side. */
  isStalePublishing: boolean;
  externalPostId: string | null;
  externalPostUrl: string | null;
  /** Short machine code — see src/social/publisher.ts's PublishErrorCode. Null unless the most recent attempt failed. */
  publishErrorCode: string | null;
  /** Safe, human summary of the most recent failure — reuses `social_posts.last_error` (0002). Null unless the most recent attempt failed. */
  lastError: string | null;
}

export type AdminSocialPageResult =
  | {
      status: "ok";
      posts: AdminSocialPostRow[];
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    }
  | { status: "error" };

export interface AdminSocialSummary {
  pendingReview: number;
  approved: number;
  scheduled: number;
  published: number;
  failed: number;
}

export type AdminSocialSummaryResult = { status: "ok"; summary: AdminSocialSummary } | { status: "error" };

export type { SocialAdminAction, SocialPlatform };

/** Result of a social admin server action, surfaced via `useActionState` — same shape as src/lib/admin/deals/types.ts's DealActionState. */
export type SocialActionState = { status: "idle" } | { status: "ok" } | { status: "error"; message: string };
export const IDLE_SOCIAL_ACTION_STATE: SocialActionState = { status: "idle" };

/**
 * Result of "Generate Social Posts" (Social Publishing Queue, task section
 * 10) — richer than SocialActionState because the admin needs to see how
 * many were created, how many were skipped for lack of an additional
 * unique product, and how many were skipped because the product has no
 * usable image yet (task: "Image missing" / "Not ready: product image
 * required" — reported distinctly so an admin can tell "go add a product
 * image" apart from "nothing left to pick"), e.g. "6 posts created, 3
 * skipped because no additional unique products were eligible, 1 skipped
 * because a product image is required."
 */
export type GenerateSocialQueueActionState =
  | { status: "idle" }
  | {
      status: "ok";
      createdCount: number;
      skippedForDuplicateProduct: number;
      /** How many otherwise-eligible products were skipped because their sale-event eligibility check (7-day cooldown / materially-cheaper-price rule, task 13 section 6) said "not yet". */
      skippedForIneligibleSaleEvent: number;
      skippedForMissingImage: number;
      requestedCount: number;
    }
  | { status: "error"; message: string };
export const IDLE_GENERATE_SOCIAL_QUEUE_STATE: GenerateSocialQueueActionState = { status: "idle" };
