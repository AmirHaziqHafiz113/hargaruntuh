/**
 * View models for Admin → Monitoring → Product Freshness. Pure types only.
 */

import type { MetricValue } from "@/lib/admin/types";
import type { ListingFreshnessStatus } from "./freshness-rules";

export const FRESHNESS_FILTERS = ["all", "FRESH", "STALE", "VERY_STALE", "NEVER_CHECKED", "MANUAL_REFRESH_REQUIRED"] as const;
export type FreshnessFilter = (typeof FRESHNESS_FILTERS)[number];

export interface AdminFreshnessFilters {
  status: FreshnessFilter;
  marketplaceSlug?: string;
  query: string;
  page: number;
  pageSize: number;
}

export interface AdminFreshnessListingRow {
  listingId: string;
  productId: string;
  productName: string;
  productSlug: string | null;
  marketplaceName: string;
  marketplaceSlug: string;
  currentPrice: number;
  currency: string;
  lastSeenAt: string | null;
  status: ListingFreshnessStatus;
  ageMs: number | null;
  refreshMethod: string;
  isActive: boolean;
  /**
   * Only meaningful when status === "MANUAL_REFRESH_REQUIRED" (Shopee).
   * Sourced from shopee_listing_refresh_state (Shopee Priority Refresh
   * Scheduler) — never implies an automatic recheck ran; the browser
   * extension is always still required. `null` = no refresh-state row yet
   * (not yet scheduled by the scheduler).
   */
  shopeeQueueLabel: string | null;
}

export type AdminFreshnessListingsResult =
  | { status: "ok"; rows: AdminFreshnessListingRow[]; page: number; pageSize: number; total: number; totalPages: number }
  | { status: "error" };

export interface AdminFreshnessKpis {
  fresh: MetricValue;
  stale: MetricValue;
  veryStale: MetricValue;
  neverChecked: MetricValue;
  manualRefreshRequired: MetricValue;
  /** Listings with a real listings.last_seen_at falling today — "Listings Observed," not "checks" (that word implies a scheduler run, which this figure does not claim). */
  listingsObservedToday: MetricValue;
}

// -----------------------------------------------------------------------------
// Usage / cost (task sections 7-11, hardened in the accuracy pass — task
// Part E). Four DISTINCT figures, never combined into one misleading number
// (task section 8):
//   retailerFetches         — actual recorded external HTTP fetch attempts
//                              (service_usage_events, service='retailer_fetch').
//   retailerTargetsChecked  — discovered_pages rows whose last_checked_at
//                              falls in this window; a target checked 5
//                              times today still counts once here (that IS
//                              what this figure means — "how many distinct
//                              targets were touched," not "how many
//                              requests were made").
//   listingsObserved        — listings with a real last_seen_at in window.
//   deepseekCalls/tavilySearches/estimatedCostUsd — unchanged.
// -----------------------------------------------------------------------------

export interface UsagePeriodTotals {
  deepseekCalls: MetricValue;
  tavilySearches: MetricValue;
  /** Actual recorded retailer HTTP fetch ATTEMPTS — service_usage_events, service='retailer_fetch'. `{status:"error"}` (not a fabricated 0) whenever usage tracking itself is unavailable. */
  retailerFetches: MetricValue;
  /** discovered_pages rows checked in this window (distinct target rows, NOT fetch attempts — see this interface's own doc). Sourced from the pre-existing discovered_pages.last_checked_at column, always available regardless of whether service_usage_events (0028) has been applied. */
  retailerTargetsChecked: MetricValue;
  /** listings with last_seen_at in this window. */
  listingsObserved: MetricValue;
  estimatedCostUsd: MetricValue;
}

export interface DeepSeekOperationBreakdownEntry {
  operation: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}

export type UsageDataAvailability = "ok" | "unavailable" | "error";

export interface AdminFreshnessUsageSection {
  availability: UsageDataAvailability;
  today: UsagePeriodTotals;
  last7Days: UsagePeriodTotals;
  last30Days: UsagePeriodTotals;
  deepSeekByOperation: DeepSeekOperationBreakdownEntry[];
  /** One row per day, last 30 days — for the "API Usage by Day" chart. Empty when `availability !== "ok"`. */
  dailySeries: Array<{ date: string; deepseekCalls: number; tavilyCalls: number; retailerFetches: number }>;
}

/**
 * Apify month-to-date budget summary (UTC calendar month). `unavailable` when
 * the ledger can't be read or the budget settings are unusable — the SAME
 * condition under which the budget guard refuses to make a paid request.
 * Spend is ESTIMATED (Apify's sync endpoint reports no billed cost).
 */
export type AdminFreshnessApifySection =
  | { status: "ok"; callsThisMonth: number; spentUsd: number; budgetUsd: number; remainingUsd: number; blocked: boolean }
  | { status: "unavailable" };

export interface AdminProductFreshnessPageData {
  kpis: AdminFreshnessKpis;
  listings: AdminFreshnessListingsResult;
  availableMarketplaces: Array<{ slug: string; name: string }>;
  usage: AdminFreshnessUsageSection;
  apify: AdminFreshnessApifySection;
  alerts: string[];
  scalingHealth: {
    /** discovered_pages row with the oldest first_discovered_at and last_checked_at still null — null when every discovered page has been checked at least once. */
    oldestUncheckedRetailerTarget: { url: string; sourceName: string; ageMs: number | null } | null;
    /** Median age (ms) across the SAME bounded listing set the freshness table/KPIs already fetched — cheap, no extra query. */
    medianListingFreshnessAgeMs: number | null;
    /** Distinct data_sources with at least one discovered_pages row checked >72h ago (or never checked). */
    retailersWithStaleTargets: MetricValue;
    /** discovered_pages rows with last_checked_at falling today (MYT) — the watcher's own real check activity, reusing the existing column (task section 1: "reuse existing factual timestamps"). */
    watchTargetsCheckedToday: MetricValue;
  };
}
