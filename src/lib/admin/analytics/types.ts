/**
 * View models + query-param contracts for /admin/analytics. Pure types
 * only — no database, no network. Reuses `MetricValue` from the overview
 * dashboard's own type module (src/lib/admin/types.ts).
 */

import type { MetricValue } from "@/lib/admin/types";

import type { AnalyticsDateRange, AnalyticsRangePreset, TrendBucket } from "./date-range";

export type { AnalyticsDateRange, AnalyticsRangePreset, TrendBucket };

// -----------------------------------------------------------------------------
// Tabs (Admin IA cleanup, section 5C) — `?tab=` URL state, same GET/searchParams
// convention every other filter on this page already uses (no client JS).
// -----------------------------------------------------------------------------

export const ADMIN_ANALYTICS_TABS = ["overview", "products", "deals", "sources", "campaigns"] as const;
export type AdminAnalyticsTab = (typeof ADMIN_ANALYTICS_TABS)[number];
export const DEFAULT_ADMIN_ANALYTICS_TAB: AdminAnalyticsTab = "overview";

// -----------------------------------------------------------------------------
// Page-level (shared) filters
// -----------------------------------------------------------------------------

/** Sentinel value the placement/campaign filter selects submit for "rows where this field is null" — never a real placement/campaign value, since both columns are free text written only by src/lib/go/record-click.ts, which never writes this literal string. */
export const UNATTRIBUTED_FILTER_VALUE = "unattributed";

/** Applies to the summary metrics, every breakdown, the trend, AND Recent Clicks — the one set of filters that scopes "what counts as in view" on this page. */
export interface AdminAnalyticsSharedFilters {
  range: AnalyticsDateRange;
  marketplaceSlug?: string;
  /** A real placement value from affiliate_clicks.placement, or UNATTRIBUTED_FILTER_VALUE for rows where it's null. */
  placement?: string;
  campaign?: string;
}

// -----------------------------------------------------------------------------
// Top Products
// -----------------------------------------------------------------------------

export const ADMIN_ANALYTICS_PRODUCT_SORT_MODES = ["clicks", "latest", "name", "price"] as const;
export type AdminAnalyticsProductSort = (typeof ADMIN_ANALYTICS_PRODUCT_SORT_MODES)[number];
export const DEFAULT_ADMIN_ANALYTICS_PRODUCT_SORT: AdminAnalyticsProductSort = "clicks";

export interface AdminAnalyticsProductFilters {
  query: string;
  sort: AdminAnalyticsProductSort;
  page: number;
  pageSize: number;
}

export interface AdminAnalyticsProductRow {
  listingId: string;
  productSlug: string | null;
  productName: string;
  listingTitle: string;
  marketplaceName: string;
  marketplaceSlug: string;
  merchantName: string | null;
  currentPrice: number;
  currency: string;
  clicks: number;
  uniqueClicks: number;
  latestClickAt: string;
  hasActiveDeal: boolean;
  activeDealDiscountPercent: number | null;
}

export type AdminAnalyticsProductsResult =
  | { status: "ok"; products: AdminAnalyticsProductRow[]; page: number; pageSize: number; total: number; totalPages: number }
  | { status: "error" };

// -----------------------------------------------------------------------------
// Top Deals
// -----------------------------------------------------------------------------

export const ADMIN_ANALYTICS_DEAL_STATUS_FILTERS = ["all", "active", "candidate", "expired"] as const;
export type AdminAnalyticsDealStatusFilter = (typeof ADMIN_ANALYTICS_DEAL_STATUS_FILTERS)[number];

export const ADMIN_ANALYTICS_DEAL_SORT_MODES = ["clicks", "score", "latest"] as const;
export type AdminAnalyticsDealSort = (typeof ADMIN_ANALYTICS_DEAL_SORT_MODES)[number];
export const DEFAULT_ADMIN_ANALYTICS_DEAL_SORT: AdminAnalyticsDealSort = "clicks";

export interface AdminAnalyticsDealFilters {
  query: string;
  status: AdminAnalyticsDealStatusFilter;
  sort: AdminAnalyticsDealSort;
  page: number;
  pageSize: number;
}

export interface AdminAnalyticsDealRow {
  dealId: string;
  listingId: string;
  productSlug: string | null;
  productName: string;
  listingTitle: string;
  marketplaceName: string;
  marketplaceSlug: string;
  status: string;
  score: number;
  clicks: number;
  uniqueClicks: number;
  latestClickAt: string;
}

export type AdminAnalyticsDealsResult =
  | { status: "ok"; deals: AdminAnalyticsDealRow[]; page: number; pageSize: number; total: number; totalPages: number }
  | { status: "error" };

// -----------------------------------------------------------------------------
// Marketplace / placement / campaign breakdowns — small, unpaginated
// -----------------------------------------------------------------------------

export interface AdminAnalyticsMarketplaceEntry {
  marketplaceName: string;
  marketplaceSlug: string;
  clicks: number;
  uniqueClicks: number;
  /** 0-100, one decimal place. 0 for every entry when there are zero clicks in range — never NaN. */
  percentage: number;
}

export interface AdminAnalyticsLabeledEntry {
  /** The real placement/campaign/source value, or null — the caller renders null as "Unattributed" (see AdminSourcesTable-style label maps elsewhere in this admin area); this module never invents that copy itself. */
  label: string | null;
  clicks: number;
  uniqueClicks: number;
  percentage: number;
}

export type AdminAnalyticsBreakdownResult<T> = { status: "ok"; entries: T[] } | { status: "error" };

// -----------------------------------------------------------------------------
// Top Categories (Affiliate Click Analytics)
// -----------------------------------------------------------------------------

export interface AdminAnalyticsCategoryEntry {
  categoryName: string;
  categorySlug: string;
  clicks: number;
  uniqueClicks: number;
  percentage: number;
}

// -----------------------------------------------------------------------------
// Top Social Campaigns (Affiliate Click Analytics, task section 5/12)
// -----------------------------------------------------------------------------

/**
 * One row per social CAMPAIGN (src/social/service.ts's campaign_id, shared
 * across every platform delivery of one campaign) whose click.campaign
 * value matches a real social_posts.campaign_id — works even when the
 * social post was manually copied/shared rather than published through
 * this codebase's own X/Threads provider integration, as long as the
 * tracked Cheapskit link (with its `campaign` param) was the one actually
 * clicked.
 */
export interface AdminAnalyticsSocialCampaignRow {
  campaignId: string;
  productName: string;
  productSlug: string | null;
  /** Every platform this campaign has a delivery row for (task section 12: "platform/source") — a campaign with both an X and a Threads delivery shows both. */
  platforms: string[];
  /** Earliest `published_at` among this campaign's delivery rows, or null when none has published yet. */
  publishedAt: string | null;
  clicks: number;
  uniqueClicks: number;
}

export type AdminAnalyticsSocialCampaignsResult =
  | { status: "ok"; campaigns: AdminAnalyticsSocialCampaignRow[] }
  | { status: "error" };

// -----------------------------------------------------------------------------
// Trend
// -----------------------------------------------------------------------------

export type AdminAnalyticsTrendResult = { status: "ok"; buckets: TrendBucket[] } | { status: "error" };

// -----------------------------------------------------------------------------
// Recent Clicks
// -----------------------------------------------------------------------------

export const ADMIN_ANALYTICS_CLICKS_SORT_DIRECTIONS = ["asc", "desc"] as const;
export type AdminAnalyticsClicksSortDirection = (typeof ADMIN_ANALYTICS_CLICKS_SORT_DIRECTIONS)[number];

export interface AdminAnalyticsRecentClicksFilters {
  query: string;
  order: AdminAnalyticsClicksSortDirection;
  page: number;
  pageSize: number;
}

export interface AdminAnalyticsClickRow {
  id: number;
  clickedAt: string;
  listingId: string;
  productSlug: string | null;
  productName: string;
  listingTitle: string;
  marketplaceName: string;
  marketplaceSlug: string;
  /** Null when this click had no deal_id, or the deal it referenced no longer resolves (deleted/orphaned) — never fabricated. */
  dealId: string | null;
  dealStatus: string | null;
  placement: string | null;
  campaign: string | null;
  /** Hostname only — never the full referrer URL/path (src/lib/go/sanitize.ts already enforces this at write time; this is the same value read back). */
  referrer: string | null;
}

export type AdminAnalyticsRecentClicksResult =
  | { status: "ok"; clicks: AdminAnalyticsClickRow[]; page: number; pageSize: number; total: number; totalPages: number }
  | { status: "error" };

// -----------------------------------------------------------------------------
// Summary metrics
// -----------------------------------------------------------------------------

export interface AdminAnalyticsSummary {
  clicksToday: MetricValue;
  clicksLast7Days: MetricValue;
  clicksLast30Days: MetricValue;
  /** Approximate — COUNT(DISTINCT visitor_hash), src/lib/go/visitor-hash.ts's daily-rotating, non-reversible hash. Never an exact "unique visitors" figure. */
  uniqueClicksToday: MetricValue;
  uniqueClicksLast7Days: MetricValue;
  uniqueClicksLast30Days: MetricValue;
  /** Distinct listing_ids clicked within the current filtered range — a bounded approximation, see queries.ts's own doc. */
  uniqueClickedListings: MetricValue;
  /** Distinct products (via listing -> product) clicked within the current filtered range — same bounded approximation as uniqueClickedListings; null (not "error") when every clicked listing's product could not be resolved, which never happens in practice since listing.product_id is NOT NULL. */
  uniqueClickedProducts: MetricValue;
  /** Highest-click marketplace within the current filtered range, or null when there are zero clicks. */
  topMarketplace: { name: string; clicks: number } | null;
  /** Highest-click product (by listing) within the current filtered range, or null when there are zero clicks. */
  topProduct: { name: string; clicks: number } | null;
  /** Highest-click traffic source within the current filtered range, or null when there are zero clicks. Label is "Unattributed" when the top source has no src/social param. */
  topSource: { name: string; clicks: number } | null;
  /** EXACT total clicks in the currently selected range (Content-Range count, not the bounded row cap) — the Overview "Total Clicks" KPI. */
  totalClicksInRange: MetricValue;
  /** Approximate distinct visitor_hash count within the currently selected range and bounded click set — the Overview "Unique Visitors" KPI. */
  uniqueVisitorsInRange: MetricValue;
  /**
   * EXACT total clicks in the equal-length period immediately preceding the
   * selected range — used only to compute the optional "+N% vs previous
   * period" KPI note. `null` (not an error) when the previous period had
   * zero clicks, since a percentage change from zero is undefined and must
   * be omitted rather than fabricated (task section 4).
   */
  previousPeriodTotalClicks: MetricValue;
}

// -----------------------------------------------------------------------------
// Aggregation truncation disclosure
// -----------------------------------------------------------------------------

/**
 * Whether the bounded click fetch (loadClicksInRange, queries.ts) captured
 * EVERY click in the selected range, or only the newest
 * MAX_ANALYTICS_CLICK_ROWS of them. Trend, the marketplace/placement/
 * campaign breakdowns, Top Products, and Top Deals are ALL derived from that
 * same bounded fetch — when `truncated` is true, every one of them reflects
 * only `analyzedCount` of the `totalInRange` clicks that actually happened,
 * and /admin/analytics must say so rather than presenting them as complete.
 *
 * Does NOT apply to clicksToday/clicksLast7Days/clicksLast30Days (real
 * `count:exact` queries, always accurate regardless of this) or to Recent
 * Clicks (true DB-level pagination over the full table, never bounded).
 */
export type AdminAnalyticsAggregationMeta =
  | { status: "ok"; analyzedCount: number; totalInRange: number; truncated: boolean }
  | { status: "error" };

/**
 * Pure mapping from a bounded click fetch's outcome to the page-level
 * disclosure metadata above. Takes a plain, structural input (not
 * queries.ts's ClicksInRangeData directly) so this can stay here — the
 * DB-free module — rather than in queries.ts, where a "server-only" +
 * supabaseAdmin import would make it unsafe to unit-test directly (see
 * aggregation-meta.test.ts).
 */
export function toAggregationMeta(
  clicksData: { analyzedCount: number; totalInRange: number; truncated: boolean } | null
): AdminAnalyticsAggregationMeta {
  return clicksData === null ? { status: "error" } : { status: "ok", ...clicksData };
}

// -----------------------------------------------------------------------------
// The whole page
// -----------------------------------------------------------------------------

/** M/11: one row per day, last 30 days — src/lib/admin/analytics/date-range.ts's own daily series builder. */
export interface AdminAnalyticsDailyClickRow {
  /** YYYY-MM-DD, Asia/Kuala_Lumpur calendar day. */
  date: string;
  totalClicks: number;
  uniqueClicks: number;
}

export type AdminAnalyticsDailySeriesResult = { status: "ok"; days: AdminAnalyticsDailyClickRow[] } | { status: "error" };

export interface AdminAnalyticsOverview {
  filters: AdminAnalyticsSharedFilters;
  summary: AdminAnalyticsSummary;
  trend: AdminAnalyticsTrendResult;
  /**
   * Daily total+unique series bucketed over the CURRENTLY SELECTED range
   * (task section 17: "all charts and tables on the current page must use
   * the SAME selected analytics period") — replaces the old fixed-30-day
   * `dailySeries` as the source for both the Overview click-trend line
   * chart and the Sources tab's daily table, computed from the same shared
   * bounded click fetch every other view on this page already uses (no
   * extra query).
   */
  rangeDailySeries: AdminAnalyticsDailySeriesResult;
  marketplaceBreakdown: AdminAnalyticsBreakdownResult<AdminAnalyticsMarketplaceEntry>;
  placementBreakdown: AdminAnalyticsBreakdownResult<AdminAnalyticsLabeledEntry>;
  campaignBreakdown: AdminAnalyticsBreakdownResult<AdminAnalyticsLabeledEntry>;
  sourceBreakdown: AdminAnalyticsBreakdownResult<AdminAnalyticsLabeledEntry>;
  deviceBreakdown: AdminAnalyticsBreakdownResult<AdminAnalyticsLabeledEntry>;
  countryBreakdown: AdminAnalyticsBreakdownResult<AdminAnalyticsLabeledEntry>;
  categoryBreakdown: AdminAnalyticsBreakdownResult<AdminAnalyticsCategoryEntry>;
  socialCampaigns: AdminAnalyticsSocialCampaignsResult;
  /** Every real, distinct placement value seen within the range — for the placement filter's own options (never a hardcoded list, per this task's explicit "show only real values" rule). */
  availablePlacements: string[];
  availableCampaigns: string[];
  /** See AdminAnalyticsAggregationMeta's own doc — covers trend/breakdowns/Top Products/Top Deals only. */
  aggregation: AdminAnalyticsAggregationMeta;
}
