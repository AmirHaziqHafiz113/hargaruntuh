/**
 * Turns raw, untrusted `searchParams` into validated AdminSocialFilters.
 * Pure — no database, no Next.js types. Reuses src/lib/admin/query's shared
 * parsing helpers throughout, per this task's explicit "reuse
 * src/lib/admin/query/" instruction — no hand-rolled duplicate parsing here.
 */

import {
  parseEnumFilter,
  parseOptionalSlug,
  parsePage,
  parsePageSize,
  parseSearchQuery,
  parseSortKey,
  type RawSearchParams,
} from "@/lib/admin/query";

import {
  ADMIN_SOCIAL_GENERATION_SOURCE_FILTERS,
  ADMIN_SOCIAL_PAGE_SIZE,
  ADMIN_SOCIAL_PAGE_SIZE_OPTIONS,
  ADMIN_SOCIAL_PLATFORM_FILTERS,
  ADMIN_SOCIAL_RETRY_FILTERS,
  ADMIN_SOCIAL_SORT_MODES,
  ADMIN_SOCIAL_STATUS_FILTERS,
  DEFAULT_ADMIN_SOCIAL_SORT,
  type AdminSocialFilters,
} from "./types";

export function parseAdminSocialFilters(searchParams: RawSearchParams): AdminSocialFilters {
  return {
    query: parseSearchQuery(searchParams.q),
    status: parseEnumFilter(searchParams.status, ADMIN_SOCIAL_STATUS_FILTERS, "all"),
    platform: parseEnumFilter(searchParams.platform, ADMIN_SOCIAL_PLATFORM_FILTERS, "all"),
    generationSource: parseEnumFilter(searchParams.generationSource, ADMIN_SOCIAL_GENERATION_SOURCE_FILTERS, "all"),
    retry: parseEnumFilter(searchParams.retry, ADMIN_SOCIAL_RETRY_FILTERS, "all"),
    marketplaceSlug: parseOptionalSlug(searchParams.marketplace),
    dealId: parseOptionalSlug(searchParams.dealId),
    sort: parseSortKey(searchParams.sort, ADMIN_SOCIAL_SORT_MODES, DEFAULT_ADMIN_SOCIAL_SORT),
    page: parsePage(searchParams.page),
    pageSize: parsePageSize(searchParams.pageSize, ADMIN_SOCIAL_PAGE_SIZE_OPTIONS, ADMIN_SOCIAL_PAGE_SIZE),
  };
}
