/**
 * Turns raw, untrusted `searchParams` into validated AdminAlertFilters.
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
  ADMIN_ALERT_PAGE_SIZE,
  ADMIN_ALERT_PAGE_SIZE_OPTIONS,
  ADMIN_ALERT_SORT_MODES,
  ADMIN_ALERT_STATUS_FILTERS,
  ADMIN_ALERT_TRIGGER_MODE_FILTERS,
  DEFAULT_ADMIN_ALERT_SORT,
  type AdminAlertFilters,
} from "./types";

export function parseAdminAlertFilters(searchParams: RawSearchParams): AdminAlertFilters {
  return {
    query: parseSearchQuery(searchParams.q),
    status: parseEnumFilter(searchParams.status, ADMIN_ALERT_STATUS_FILTERS, "all"),
    triggerMode: parseEnumFilter(searchParams.triggerMode, ADMIN_ALERT_TRIGGER_MODE_FILTERS, "all"),
    marketplaceSlug: parseOptionalSlug(searchParams.marketplace),
    sort: parseSortKey(searchParams.sort, ADMIN_ALERT_SORT_MODES, DEFAULT_ADMIN_ALERT_SORT),
    page: parsePage(searchParams.page),
    pageSize: parsePageSize(searchParams.pageSize, ADMIN_ALERT_PAGE_SIZE_OPTIONS, ADMIN_ALERT_PAGE_SIZE),
  };
}
