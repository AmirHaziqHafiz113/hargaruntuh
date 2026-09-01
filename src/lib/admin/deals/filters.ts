/**
 * Turns raw, untrusted `searchParams` into fully validated AdminDealFilters.
 * Pure — no database, no Next.js types — mirrors the same shape/philosophy
 * as src/lib/deals/filters.ts and src/lib/products/search-filters.ts.
 */

import type { RawSearchParams } from "@/lib/deals/filters";
import { parsePageSize } from "@/lib/admin/query";

import {
  ADMIN_DEAL_MANAGEMENT_FILTERS,
  ADMIN_DEAL_SORT_MODES,
  ADMIN_DEAL_STATUS_FILTERS,
  ADMIN_DEALS_PAGE_SIZE,
  ADMIN_DEALS_PAGE_SIZE_OPTIONS,
  DEFAULT_ADMIN_DEAL_SORT,
  DEFAULT_ADMIN_DEAL_STATUS_FILTER,
  type AdminDealFilters,
  type AdminDealManagementFilter,
  type AdminDealSort,
  type AdminDealStatusFilter,
} from "./types";
import { clampMinScore, normalizeAdminDealQuery } from "./validation";

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Step 1 Part 17: no `?status=` at all means "Deals Worth Publishing" (active only) — an admin must explicitly choose `?status=all` to see every deal. */
function readStatus(raw: string | string[] | undefined): AdminDealStatusFilter {
  const value = firstValue(raw);

  return (ADMIN_DEAL_STATUS_FILTERS as readonly string[]).includes(value ?? "")
    ? (value as AdminDealStatusFilter)
    : DEFAULT_ADMIN_DEAL_STATUS_FILTER;
}

function readManagement(raw: string | string[] | undefined): AdminDealManagementFilter {
  const value = firstValue(raw);

  return (ADMIN_DEAL_MANAGEMENT_FILTERS as readonly string[]).includes(value ?? "")
    ? (value as AdminDealManagementFilter)
    : "all";
}

function readSort(raw: string | string[] | undefined): AdminDealSort {
  const value = firstValue(raw);

  return (ADMIN_DEAL_SORT_MODES as readonly string[]).includes(value ?? "")
    ? (value as AdminDealSort)
    : DEFAULT_ADMIN_DEAL_SORT;
}

/** A positive integer, or 1. Does not know about `totalPages` — the query layer clamps that. */
function readPage(raw: string | string[] | undefined): number {
  const value = firstValue(raw);
  const parsed = value === undefined ? NaN : Number(value);

  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
}

function readSlug(raw: string | string[] | undefined): string | undefined {
  const value = firstValue(raw)?.trim();

  return value && value.length > 0 ? value : undefined;
}

function readMinScore(raw: string | string[] | undefined): number | undefined {
  const value = firstValue(raw);

  if (value === undefined) {
    return undefined;
  }

  return clampMinScore(Number(value));
}

export function parseAdminDealFilters(searchParams: RawSearchParams): AdminDealFilters {
  return {
    query: normalizeAdminDealQuery(firstValue(searchParams.q) ?? ""),
    status: readStatus(searchParams.status),
    management: readManagement(searchParams.management),
    marketplaceSlug: readSlug(searchParams.marketplace),
    minScore: readMinScore(searchParams.minScore),
    sort: readSort(searchParams.sort),
    page: readPage(searchParams.page),
    pageSize: parsePageSize(searchParams.pageSize, ADMIN_DEALS_PAGE_SIZE_OPTIONS, ADMIN_DEALS_PAGE_SIZE),
  };
}
