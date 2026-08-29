/**
 * Turns raw, untrusted `searchParams` into validated AdminOperationalEventFilters.
 * Pure — no database, no Next.js types. Reuses src/lib/admin/query's shared
 * parsing helpers throughout — per this task's explicit "Use existing
 * src/lib/admin/query/" instruction, no hand-rolled duplicate parsing, and no
 * arbitrary DB column ordering (every enum-shaped value goes through the
 * shared allowlist helpers).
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
  ADMIN_OPERATIONAL_ACK_FILTERS,
  ADMIN_OPERATIONAL_EVENT_TYPE_FILTERS,
  ADMIN_OPERATIONAL_PAGE_SIZE,
  ADMIN_OPERATIONAL_PAGE_SIZE_OPTIONS,
  ADMIN_OPERATIONAL_SEVERITY_FILTERS,
  ADMIN_OPERATIONAL_SORT_MODES,
  ADMIN_OPERATIONAL_TIME_RANGE_FILTERS,
  DEFAULT_ADMIN_OPERATIONAL_SORT,
  type AdminOperationalEventFilters,
} from "./types";

export function parseAdminOperationalEventFilters(searchParams: RawSearchParams): AdminOperationalEventFilters {
  return {
    query: parseSearchQuery(searchParams.q),
    severity: parseEnumFilter(searchParams.severity, ADMIN_OPERATIONAL_SEVERITY_FILTERS, "all"),
    eventType: parseEnumFilter(searchParams.eventType, ADMIN_OPERATIONAL_EVENT_TYPE_FILTERS, "all"),
    sourceId: parseOptionalSlug(searchParams.sourceId),
    acknowledged: parseEnumFilter(searchParams.acknowledged, ADMIN_OPERATIONAL_ACK_FILTERS, "all"),
    timeRange: parseEnumFilter(searchParams.timeRange, ADMIN_OPERATIONAL_TIME_RANGE_FILTERS, "all"),
    sort: parseSortKey(searchParams.sort, ADMIN_OPERATIONAL_SORT_MODES, DEFAULT_ADMIN_OPERATIONAL_SORT),
    page: parsePage(searchParams.page),
    pageSize: parsePageSize(searchParams.pageSize, ADMIN_OPERATIONAL_PAGE_SIZE_OPTIONS, ADMIN_OPERATIONAL_PAGE_SIZE),
  };
}
