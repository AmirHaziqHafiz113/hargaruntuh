/**
 * Turns raw, untrusted `searchParams` into validated AdminImportFilters.
 * Pure — no database, no Next.js types. Mirrors
 * src/lib/admin/catalog/listing-filters.ts's exact shape.
 */

import type { RawSearchParams } from "@/lib/deals/filters";
import { parsePageSize, parseSearchQuery } from "@/lib/admin/query";

import {
  ADMIN_IMPORT_PERIOD_FILTERS,
  ADMIN_IMPORT_SORT_MODES,
  ADMIN_IMPORT_STATUS_FILTERS,
  ADMIN_IMPORTS_PAGE_SIZE,
  ADMIN_IMPORTS_PAGE_SIZE_OPTIONS,
  DEFAULT_ADMIN_IMPORT_SORT,
  type AdminImportFilters,
  type AdminImportPeriodFilter,
  type AdminImportSort,
  type AdminImportStatusFilter,
} from "./types";

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function readSlug(raw: string | string[] | undefined): string | undefined {
  const value = firstValue(raw)?.trim();

  return value && value.length > 0 ? value : undefined;
}

function readStatus(raw: string | string[] | undefined): AdminImportStatusFilter {
  const value = firstValue(raw);

  return (ADMIN_IMPORT_STATUS_FILTERS as readonly string[]).includes(value ?? "")
    ? (value as AdminImportStatusFilter)
    : "all";
}

function readPeriod(raw: string | string[] | undefined): AdminImportPeriodFilter {
  const value = firstValue(raw);

  return (ADMIN_IMPORT_PERIOD_FILTERS as readonly string[]).includes(value ?? "")
    ? (value as AdminImportPeriodFilter)
    : "all";
}

function readSort(raw: string | string[] | undefined): AdminImportSort {
  const value = firstValue(raw);

  return (ADMIN_IMPORT_SORT_MODES as readonly string[]).includes(value ?? "")
    ? (value as AdminImportSort)
    : DEFAULT_ADMIN_IMPORT_SORT;
}

function readPage(raw: string | string[] | undefined): number {
  const value = firstValue(raw);
  const parsed = value === undefined ? NaN : Number(value);

  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
}

export function parseAdminImportFilters(searchParams: RawSearchParams): AdminImportFilters {
  return {
    query: parseSearchQuery(searchParams.q),
    sourceSlug: readSlug(searchParams.source),
    status: readStatus(searchParams.status),
    marketplaceSlug: readSlug(searchParams.marketplace),
    period: readPeriod(searchParams.period),
    sort: readSort(searchParams.sort),
    page: readPage(searchParams.page),
    pageSize: parsePageSize(searchParams.pageSize, ADMIN_IMPORTS_PAGE_SIZE_OPTIONS, ADMIN_IMPORTS_PAGE_SIZE),
  };
}

/** For /admin/imports/[id]'s separate error-list pagination — same page-reading rule, own param name so it doesn't collide with the run list's `page`. */
export function readErrorPage(searchParams: RawSearchParams): number {
  return readPage(searchParams.errorPage);
}

/**
 * Builds an /admin/imports/[id] link preserving every other query param and
 * setting `errorPage`. A small local equivalent of
 * src/lib/deals/filters.ts's buildDealsPageHref (which hardcodes the param
 * name "page") — written separately here rather than generalizing that
 * shared, cross-page helper for one call site.
 */
export function buildErrorPageHref(currentSearchParams: RawSearchParams, page: number, runId: string): string {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(currentSearchParams)) {
    if (key === "errorPage") {
      continue;
    }

    const single = firstValue(value);

    if (single !== undefined && single.length > 0) {
      params.set(key, single);
    }
  }

  if (page > 1) {
    params.set("errorPage", String(page));
  }

  const basePath = `/admin/imports/${runId}`;
  const query = params.toString();

  return query.length > 0 ? `${basePath}?${query}` : basePath;
}
