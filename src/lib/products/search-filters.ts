/**
 * Turns raw, untrusted `searchParams` into a fully validated
 * ProductSearchFilters for /search. Pure — no database, no Next.js types —
 * mirrors the exact same shape/philosophy as src/lib/deals/filters.ts.
 */

import type { RawSearchParams } from "@/lib/deals/filters";

import { normalizeSearchQuery } from "./search-query";
import {
  DEFAULT_PRODUCT_SEARCH_SORT,
  PRODUCT_SEARCH_SORT_MODES,
  type ProductSearchFilters,
  type ProductSearchSort,
} from "./types";

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function readSort(raw: string | string[] | undefined): ProductSearchSort {
  const value = firstValue(raw);

  return (PRODUCT_SEARCH_SORT_MODES as readonly string[]).includes(value ?? "")
    ? (value as ProductSearchSort)
    : DEFAULT_PRODUCT_SEARCH_SORT;
}

/** A positive integer, or 1. Does not know about `totalPages` — the query layer clamps that. */
function readPage(raw: string | string[] | undefined): number {
  const value = firstValue(raw);
  const parsed = value === undefined ? NaN : Number(value);

  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
}

/**
 * Parses one query-string object into safe ProductSearchFilters. `query` may
 * legitimately end up empty (no `q` supplied, or `q` was blank/whitespace
 * only) — that is a valid state meaning "no search yet", not an error.
 */
export function parseProductSearchFilters(
  searchParams: RawSearchParams
): ProductSearchFilters {
  return {
    query: normalizeSearchQuery(firstValue(searchParams.q) ?? ""),
    sort: readSort(searchParams.sort),
    page: readPage(searchParams.page),
  };
}
