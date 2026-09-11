/**
 * Turns raw, untrusted `searchParams` into validated analytics filters.
 * Pure — no database, no Next.js types. Built entirely on the shared
 * src/lib/admin/query/ helpers (this is their first real consumer).
 *
 * Three independently paginated sections share this one page (Top Products,
 * Top Deals, Recent Clicks), so each uses its own param PREFIX
 * (`products*`, `deals*`, `clicks*`) rather than colliding on a bare `page`/
 * `sort` — the same technique src/lib/admin/imports/filters.ts already uses
 * for /admin/imports/[id]'s error list (`errorPage`, distinct from the
 * parent list's `page`).
 */

import {
  parseEnumFilter,
  parseOptionalSlug,
  parsePage,
  parsePageSize,
  parseSearchQuery,
  parseSortDirection,
  type RawSearchParams,
} from "@/lib/admin/query";

import { ANALYTICS_RANGE_PRESETS, resolveAnalyticsDateRange, type AnalyticsRangePreset } from "./date-range";
import {
  ADMIN_ANALYTICS_DEAL_SORT_MODES,
  ADMIN_ANALYTICS_DEAL_STATUS_FILTERS,
  ADMIN_ANALYTICS_PRODUCT_SORT_MODES,
  ADMIN_ANALYTICS_TABS,
  DEFAULT_ADMIN_ANALYTICS_DEAL_SORT,
  DEFAULT_ADMIN_ANALYTICS_PRODUCT_SORT,
  DEFAULT_ADMIN_ANALYTICS_TAB,
  type AdminAnalyticsDealFilters,
  type AdminAnalyticsProductFilters,
  type AdminAnalyticsRecentClicksFilters,
  type AdminAnalyticsSharedFilters,
  type AdminAnalyticsTab,
} from "./types";

export const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 25;
const DEFAULT_BREAKDOWN_PAGE_SIZE = 10;

const DEFAULT_RANGE_PRESET: AnalyticsRangePreset = "30d";

/** `?tab=` — an unrecognized/missing value falls back to "overview", never a blank/broken page. */
export function parseAdminAnalyticsTab(searchParams: RawSearchParams): AdminAnalyticsTab {
  return parseEnumFilter(searchParams.tab, ADMIN_ANALYTICS_TABS, DEFAULT_ADMIN_ANALYTICS_TAB);
}

/**
 * Builds the href for a tab link that preserves every OTHER existing query
 * param (range/marketplace/placement/campaign/product & deal filters, etc.)
 * — switching tabs must never reset a filter the admin already set. Only
 * `tab` itself is overridden; array-valued params (none exist on this page
 * today, but handled for correctness) keep every value.
 */
export function buildAdminAnalyticsTabHref(searchParams: RawSearchParams, tab: AdminAnalyticsTab): string {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(searchParams)) {
    if (key === "tab" || value === undefined) {
      continue;
    }

    if (Array.isArray(value)) {
      for (const entry of value) {
        params.append(key, entry);
      }
    } else {
      params.set(key, value);
    }
  }

  params.set("tab", tab);

  return `/admin/analytics?${params.toString()}`;
}

/**
 * Builds the href for a quick date-range preset link (task section 3: "make
 * common options easy") — preserves every other existing query param
 * (tab, marketplace, placement, campaign, etc.) except `range`/`from`/`to`,
 * which a preset link always overrides outright (a quick "30 Days" click
 * must not be quietly merged with a leftover custom `from`/`to`).
 */
export function buildAdminAnalyticsRangeHref(searchParams: RawSearchParams, preset: AnalyticsRangePreset): string {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(searchParams)) {
    if (key === "range" || key === "from" || key === "to" || value === undefined) {
      continue;
    }

    if (Array.isArray(value)) {
      for (const entry of value) {
        params.append(key, entry);
      }
    } else {
      params.set(key, value);
    }
  }

  params.set("range", preset);

  return `/admin/analytics?${params.toString()}`;
}

export function parseAdminAnalyticsSharedFilters(searchParams: RawSearchParams, now: Date = new Date()): AdminAnalyticsSharedFilters {
  const preset = parseEnumFilter(searchParams.range, ANALYTICS_RANGE_PRESETS, DEFAULT_RANGE_PRESET);
  const range = resolveAnalyticsDateRange(
    preset,
    { from: parseOptionalSlug(searchParams.from), to: parseOptionalSlug(searchParams.to) },
    now
  );

  return {
    range,
    marketplaceSlug: parseOptionalSlug(searchParams.marketplace),
    placement: parseOptionalSlug(searchParams.placement),
    campaign: parseOptionalSlug(searchParams.campaign),
  };
}

export function parseAdminAnalyticsProductFilters(searchParams: RawSearchParams): AdminAnalyticsProductFilters {
  return {
    query: parseSearchQuery(searchParams.productsQ),
    sort: parseEnumFilter(searchParams.productsSort, ADMIN_ANALYTICS_PRODUCT_SORT_MODES, DEFAULT_ADMIN_ANALYTICS_PRODUCT_SORT),
    page: parsePage(searchParams.productsPage),
    pageSize: parsePageSize(searchParams.productsPageSize, PAGE_SIZE_OPTIONS, DEFAULT_BREAKDOWN_PAGE_SIZE),
  };
}

export function parseAdminAnalyticsDealFilters(searchParams: RawSearchParams): AdminAnalyticsDealFilters {
  return {
    query: parseSearchQuery(searchParams.dealsQ),
    status: parseEnumFilter(searchParams.dealsStatus, ADMIN_ANALYTICS_DEAL_STATUS_FILTERS, "all"),
    sort: parseEnumFilter(searchParams.dealsSort, ADMIN_ANALYTICS_DEAL_SORT_MODES, DEFAULT_ADMIN_ANALYTICS_DEAL_SORT),
    page: parsePage(searchParams.dealsPage),
    pageSize: parsePageSize(searchParams.dealsPageSize, PAGE_SIZE_OPTIONS, DEFAULT_BREAKDOWN_PAGE_SIZE),
  };
}

export function parseAdminAnalyticsRecentClicksFilters(searchParams: RawSearchParams): AdminAnalyticsRecentClicksFilters {
  return {
    query: parseSearchQuery(searchParams.clicksQ),
    order: parseSortDirection(searchParams.clicksOrder, "desc"),
    page: parsePage(searchParams.clicksPage),
    pageSize: parsePageSize(searchParams.clicksPageSize, PAGE_SIZE_OPTIONS, DEFAULT_PAGE_SIZE),
  };
}
