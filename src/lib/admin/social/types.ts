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
  dealId: string;
  platform: string;
  status: SocialPostStatus;
  caption: string;
  destinationUrl: string | null;
  imageUrl: string | null;
  scheduledAt: string | null;
  publishedAt: string | null;
  contentVersion: number;
  generationSource: SocialGenerationSource;
  createdAt: string;
  updatedAt: string;
  productSlug: string | null;
  productName: string;
  marketplaceName: string;
  marketplaceSlug: string;
  dealScore: number;
  dealStatus: string;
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
