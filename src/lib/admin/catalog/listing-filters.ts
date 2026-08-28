/**
 * Turns raw, untrusted `searchParams` into fully validated
 * AdminListingFilters. Pure — no database, no Next.js types.
 */

import type { RawSearchParams } from "@/lib/deals/filters";
import { parsePageSize } from "@/lib/admin/query";
import { normalizeSearchQuery } from "@/lib/products/search-query";

import {
  ADMIN_LISTING_ACTIVE_FILTERS,
  ADMIN_LISTING_DEAL_FILTERS,
  ADMIN_LISTING_SORT_MODES,
  ADMIN_LISTINGS_PAGE_SIZE,
  ADMIN_LISTINGS_PAGE_SIZE_OPTIONS,
  ADMIN_PRICE_HEALTH_FILTERS,
  DEFAULT_ADMIN_LISTING_SORT,
  type AdminListingActiveFilter,
  type AdminListingDealFilter,
  type AdminListingFilters,
  type AdminListingSort,
  type AdminPriceHealthFilter,
} from "./types";

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function readSlug(raw: string | string[] | undefined): string | undefined {
  const value = firstValue(raw)?.trim();

  return value && value.length > 0 ? value : undefined;
}

function readActive(raw: string | string[] | undefined): AdminListingActiveFilter {
  const value = firstValue(raw);

  return (ADMIN_LISTING_ACTIVE_FILTERS as readonly string[]).includes(value ?? "")
    ? (value as AdminListingActiveFilter)
    : "all";
}

function readDeal(raw: string | string[] | undefined): AdminListingDealFilter {
  const value = firstValue(raw);

  return (ADMIN_LISTING_DEAL_FILTERS as readonly string[]).includes(value ?? "")
    ? (value as AdminListingDealFilter)
    : "all";
}

function readPriceHealth(raw: string | string[] | undefined): AdminPriceHealthFilter {
  const value = firstValue(raw);

  return (ADMIN_PRICE_HEALTH_FILTERS as readonly string[]).includes(value ?? "")
    ? (value as AdminPriceHealthFilter)
    : "all";
}

function readSort(raw: string | string[] | undefined): AdminListingSort {
  const value = firstValue(raw);

  return (ADMIN_LISTING_SORT_MODES as readonly string[]).includes(value ?? "")
    ? (value as AdminListingSort)
    : DEFAULT_ADMIN_LISTING_SORT;
}

function readPage(raw: string | string[] | undefined): number {
  const value = firstValue(raw);
  const parsed = value === undefined ? NaN : Number(value);

  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
}

export function parseAdminListingFilters(searchParams: RawSearchParams): AdminListingFilters {
  return {
    query: normalizeSearchQuery(firstValue(searchParams.q) ?? ""),
    marketplaceSlug: readSlug(searchParams.marketplace),
    merchantQuery: readSlug(searchParams.merchant),
    active: readActive(searchParams.active),
    deal: readDeal(searchParams.deal),
    priceHealth: readPriceHealth(searchParams.priceHealth),
    sort: readSort(searchParams.sort),
    page: readPage(searchParams.page),
    pageSize: parsePageSize(searchParams.pageSize, ADMIN_LISTINGS_PAGE_SIZE_OPTIONS, ADMIN_LISTINGS_PAGE_SIZE),
  };
}
