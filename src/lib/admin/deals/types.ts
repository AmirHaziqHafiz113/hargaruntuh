/**
 * View models for /admin/deals. Pure types only — no database, no network.
 * Reuses DealStatus/ManagementSource from the deal engine's own type module
 * (src/deals/types.ts, explicitly documented there as "safe to import
 * anywhere") rather than redeclaring the same unions.
 */

import type { DealStatus, ManagementSource } from "@/deals/types";

export const ADMIN_DEAL_STATUS_FILTERS = [
  "all",
  "active",
  "candidate",
  "expired",
  "rejected",
  "hidden",
] as const;

export type AdminDealStatusFilter = (typeof ADMIN_DEAL_STATUS_FILTERS)[number];

/**
 * Step 1 Part 17: /admin/deals defaults to "Deals Worth Publishing" —
 * active, AI-judged-STRONG_DEAL deals only — rather than every raw
 * product/candidate/AI-IGNORE/AI-WATCH/expired/rejected row. An admin can
 * still reach the full list by explicitly choosing "All Statuses" in the
 * filter form (?status=all).
 */
export const DEFAULT_ADMIN_DEAL_STATUS_FILTER: AdminDealStatusFilter = "active";

export const ADMIN_DEAL_MANAGEMENT_FILTERS = ["all", "automated", "manual"] as const;

export type AdminDealManagementFilter = (typeof ADMIN_DEAL_MANAGEMENT_FILTERS)[number];

export const ADMIN_DEAL_SORT_MODES = [
  "newest",
  "score",
  "biggest-drop",
  "lowest-price",
  "highest-price",
] as const;

export type AdminDealSort = (typeof ADMIN_DEAL_SORT_MODES)[number];

export const DEFAULT_ADMIN_DEAL_SORT: AdminDealSort = "newest";

/** Default `?pageSize=` — see queries.ts, which re-exports this alongside the actual query logic. */
export const ADMIN_DEALS_PAGE_SIZE = 25;
/** Allowed values for `?pageSize=` — validated by src/lib/admin/query's parsePageSize, which falls back to ADMIN_DEALS_PAGE_SIZE for anything else. */
export const ADMIN_DEALS_PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

/**
 * A fully validated, safe-to-query set of admin deal filters — the output of
 * src/lib/admin/deals/filters.ts, never raw `searchParams` strings.
 */
export interface AdminDealFilters {
  /** Trimmed, whitespace-collapsed, length-capped. Empty means "no search". */
  query: string;
  status: AdminDealStatusFilter;
  management: AdminDealManagementFilter;
  /** A real marketplace slug, or undefined for "all marketplaces". Not validated against a known list — an unrecognized slug simply matches zero rows. */
  marketplaceSlug?: string;
  /** 0–100 inclusive, or undefined. */
  minScore?: number;
  sort: AdminDealSort;
  /** >= 1. May still exceed the true last page — the query layer clamps it. */
  page: number;
  /** One of ADMIN_DEALS_PAGE_SIZE_OPTIONS (src/lib/admin/deals/queries.ts) — validated by src/lib/admin/query's parsePageSize, never an arbitrary admin-supplied value. */
  pageSize: number;
}

/**
 * Step 1 Part 18/33: the AI metadata layered onto a website deal's own
 * `deals.reason` jsonb by src/deals/website-candidate.ts (aiVerifier) and
 * src/deals/verify-website-candidate.ts (aiJudge) — read-only display data,
 * parsed defensively from JSON that was never validated against a strict
 * schema at write time. `null` (the whole object, or any individual field)
 * simply means that stage hasn't run yet for this deal, e.g. a
 * trusted-marketplace deal never carries any of this.
 */
export interface AdminDealAiMetadata {
  verifierVerdict: string | null;
  verifierConfidence: number | null;
  verifierReason: string | null;
  judgeVerdict: string | null;
  judgeScore: number | null;
  judgeReason: string | null;
  /** The later of aiVerifier.verifiedAt / aiJudge.judgedAt, when either is present — "last verified" for the admin card (Part 18). */
  lastVerifiedAt: string | null;
}

/**
 * One row in the admin deals table — full operational detail the public
 * deal views never expose (every status, management_source, raw
 * timestamps). Never derived from public RLS-scoped reads.
 */
export interface AdminDealRow {
  dealId: string;
  listingId: string;
  listingTitle: string;
  productSlug: string | null;
  marketplaceName: string;
  marketplaceSlug: string;
  merchantName: string | null;
  /** The listing's live current price — may differ from `dealCurrentPrice` if the price moved since this deal was last evaluated. */
  listingCurrentPrice: number;
  /** The deal row's own recorded `current_price` at last evaluation/moderation. */
  dealCurrentPrice: number;
  referencePrice: number | null;
  savingsAmount: number | null;
  discountPercent: number | null;
  score: number;
  status: DealStatus;
  managementSource: ManagementSource;
  detectedAt: string;
  startsAt: string;
  expiresAt: string | null;
  /** The newest social_posts row for this deal, if any — see src/lib/admin/social/queries.ts's loadSocialPostSummariesForDeals (one batched lookup per page, never one query per row). Null when no social post has ever been generated for this deal. */
  socialPost: { id: string; status: string } | null;
  /** True when this listing's marketplace is backed by a `web-crawl` data source (Phase 5/6) — drives whether the "Verify Deal" action (src/components/admin/deals/VerifyDealButton.tsx) can render for this row. Never a UI redesign signal beyond that one conditional. */
  isWebsiteSource: boolean;
  /** Null when this deal carries no AI metadata at all (e.g. a trusted-marketplace deal, or a website deal not yet AI-verified). */
  ai: AdminDealAiMetadata | null;
}

export type AdminDealsPageResult =
  | {
      status: "ok";
      deals: AdminDealRow[];
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    }
  | { status: "error" };

export type AdminDealAction =
  | "activate"
  | "hide"
  | "reject"
  | "expire"
  | "return-to-automation";

/** Result of a moderation server action, surfaced to the client via `useActionState`. */
export type DealActionState = { status: "idle" } | { status: "ok" } | { status: "error"; message: string };

export const IDLE_DEAL_ACTION_STATE: DealActionState = { status: "idle" };

/**
 * Result of the "Verify Deal" action (src/lib/admin/deals/verify-actions.ts)
 * — see src/deals/verify-website-candidate.ts for the outcome/fact shapes
 * this mirrors. `not_eligible` covers every eligibility rejection (already-
 * active/manual/trusted-marketplace/etc.) with one safe, generic message —
 * the action re-checks eligibility itself regardless of which button the
 * admin happened to see.
 */
export type VerifyDealActionState =
  | { status: "idle" }
  | {
      status: "result";
      outcome: "activated" | "watch" | "rejected" | "expired" | "failed" | "inconclusive";
      reason: string;
      previousObservedPrice: number | null;
      candidatePrice: number;
      refetchedPrice: number | null;
      productConfirmed: boolean | null;
      identityMatched: boolean | null;
      judgeVerdict: string | null;
      judgeScore: number | null;
    }
  | { status: "not_eligible"; message: string }
  | { status: "error"; message: string };

export const IDLE_VERIFY_DEAL_ACTION_STATE: VerifyDealActionState = { status: "idle" };
