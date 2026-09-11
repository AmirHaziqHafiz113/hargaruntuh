import { parseEnumFilter, parseOptionalSlug, parsePage, parsePageSize, parseSearchQuery, type RawSearchParams } from "@/lib/admin/query";

import { FRESHNESS_FILTERS, type AdminFreshnessFilters, type FreshnessFilter } from "./freshness-types";

export const FRESHNESS_PAGE_SIZE_OPTIONS = [25, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 50;

export function parseAdminFreshnessFilters(searchParams: RawSearchParams): AdminFreshnessFilters {
  return {
    status: parseEnumFilter(searchParams.status, FRESHNESS_FILTERS, "all" as FreshnessFilter),
    marketplaceSlug: parseOptionalSlug(searchParams.marketplace),
    query: parseSearchQuery(searchParams.q),
    page: parsePage(searchParams.page),
    pageSize: parsePageSize(searchParams.pageSize, FRESHNESS_PAGE_SIZE_OPTIONS, DEFAULT_PAGE_SIZE),
  };
}
