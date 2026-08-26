/**
 * Turns raw, untrusted `searchParams` into a fully validated
 * ProductCatalogFilters for /products. Pure — no database, no Next.js
 * types — mirrors the same shape/philosophy as src/lib/deals/filters.ts and
 * src/lib/products/search-filters.ts.
 */

import type { RawSearchParams } from "@/lib/deals/filters";

import {
  DEFAULT_PRODUCT_CATALOG_SORT,
  DEFAULT_PRODUCT_DEAL_FILTER,
  PRODUCT_CATALOG_SORT_MODES,
  PRODUCT_DEAL_FILTER_MODES,
  type ProductCatalogFilters,
  type ProductCatalogSort,
  type ProductDealFilter,
} from "./types";

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Trimmed, non-empty string, or undefined — used for slug-shaped filters. Unrecognized slugs are not validated against a known list here; they simply match zero rows at the database (see /category/[slug]'s own filters.ts for the same reasoning). */
function readSlug(raw: string | string[] | undefined): string | undefined {
  const value = firstValue(raw)?.trim();

  return value && value.length > 0 ? value : undefined;
}

function readSort(raw: string | string[] | undefined): ProductCatalogSort {
  const value = firstValue(raw);

  return (PRODUCT_CATALOG_SORT_MODES as readonly string[]).includes(value ?? "")
    ? (value as ProductCatalogSort)
    : DEFAULT_PRODUCT_CATALOG_SORT;
}

function readDealFilter(raw: string | string[] | undefined): ProductDealFilter {
  const value = firstValue(raw);

  return (PRODUCT_DEAL_FILTER_MODES as readonly string[]).includes(value ?? "")
    ? (value as ProductDealFilter)
    : DEFAULT_PRODUCT_DEAL_FILTER;
}

/** A positive integer, or 1. Does not know about `totalPages` — the query layer clamps that. */
function readPage(raw: string | string[] | undefined): number {
  const value = firstValue(raw);
  const parsed = value === undefined ? NaN : Number(value);

  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
}

export function parseProductCatalogFilters(
  searchParams: RawSearchParams
): ProductCatalogFilters {
  return {
    categorySlug: readSlug(searchParams.category),
    marketplaceSlug: readSlug(searchParams.marketplace),
    dealFilter: readDealFilter(searchParams.deal),
    sort: readSort(searchParams.sort),
    page: readPage(searchParams.page),
  };
}
