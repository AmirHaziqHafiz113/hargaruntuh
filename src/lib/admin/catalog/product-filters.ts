/**
 * Turns raw, untrusted `searchParams` into fully validated
 * AdminProductFilters. Pure — no database, no Next.js types — mirrors the
 * same shape/philosophy as src/lib/products/catalog-filters.ts and
 * src/lib/admin/deals/filters.ts.
 */

import type { RawSearchParams } from "@/lib/deals/filters";
import { parsePageSize } from "@/lib/admin/query";
import { normalizeSearchQuery } from "@/lib/products/search-query";

import {
  ADMIN_PRODUCT_AVAILABILITY_FILTERS,
  ADMIN_PRODUCT_DEAL_FILTERS,
  ADMIN_PRODUCT_SORT_MODES,
  ADMIN_PRODUCT_VISIBILITY_FILTERS,
  ADMIN_PRODUCTS_PAGE_SIZE,
  ADMIN_PRODUCTS_PAGE_SIZE_OPTIONS,
  DEFAULT_ADMIN_PRODUCT_SORT,
  DEFAULT_ADMIN_PRODUCT_VISIBILITY,
  type AdminProductAvailabilityFilter,
  type AdminProductDealFilter,
  type AdminProductFilters,
  type AdminProductSort,
  type AdminProductVisibilityFilter,
} from "./types";

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function readSlug(raw: string | string[] | undefined): string | undefined {
  const value = firstValue(raw)?.trim();

  return value && value.length > 0 ? value : undefined;
}

function readDeal(raw: string | string[] | undefined): AdminProductDealFilter {
  const value = firstValue(raw);

  return (ADMIN_PRODUCT_DEAL_FILTERS as readonly string[]).includes(value ?? "")
    ? (value as AdminProductDealFilter)
    : "all";
}

function readAvailability(raw: string | string[] | undefined): AdminProductAvailabilityFilter {
  const value = firstValue(raw);

  return (ADMIN_PRODUCT_AVAILABILITY_FILTERS as readonly string[]).includes(value ?? "")
    ? (value as AdminProductAvailabilityFilter)
    : "all";
}

function readVisibility(raw: string | string[] | undefined): AdminProductVisibilityFilter {
  const value = firstValue(raw);

  return (ADMIN_PRODUCT_VISIBILITY_FILTERS as readonly string[]).includes(value ?? "")
    ? (value as AdminProductVisibilityFilter)
    : DEFAULT_ADMIN_PRODUCT_VISIBILITY;
}

function readSort(raw: string | string[] | undefined): AdminProductSort {
  const value = firstValue(raw);

  return (ADMIN_PRODUCT_SORT_MODES as readonly string[]).includes(value ?? "")
    ? (value as AdminProductSort)
    : DEFAULT_ADMIN_PRODUCT_SORT;
}

function readPage(raw: string | string[] | undefined): number {
  const value = firstValue(raw);
  const parsed = value === undefined ? NaN : Number(value);

  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
}

export function parseAdminProductFilters(searchParams: RawSearchParams): AdminProductFilters {
  return {
    query: normalizeSearchQuery(firstValue(searchParams.q) ?? ""),
    categorySlug: readSlug(searchParams.category),
    marketplaceSlug: readSlug(searchParams.marketplace),
    deal: readDeal(searchParams.deal),
    availability: readAvailability(searchParams.availability),
    visibility: readVisibility(searchParams.visibility),
    sort: readSort(searchParams.sort),
    page: readPage(searchParams.page),
    pageSize: parsePageSize(searchParams.pageSize, ADMIN_PRODUCTS_PAGE_SIZE_OPTIONS, ADMIN_PRODUCTS_PAGE_SIZE),
  };
}
