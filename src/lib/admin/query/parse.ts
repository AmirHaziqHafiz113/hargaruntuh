/**
 * Shared, pure parsing helpers for admin list pages' URL query parameters.
 *
 * Every existing admin filter module (src/lib/admin/deals/filters.ts,
 * src/lib/admin/catalog/product-filters.ts, listing-filters.ts,
 * src/lib/admin/imports/filters.ts) already hand-rolls its own small
 * versions of most of these — this module does NOT replace them (each is
 * working, tested code; rewriting them to adopt this module would be
 * standardizing for its own sake, not fixing a gap). It exists so NEW admin
 * query-param parsing (starting with /admin/analytics) has one shared,
 * tested place to come from instead of writing an eighth copy of
 * `firstValue`/`readPage`.
 *
 * No database, no Next.js types. Every function is total: a bad/missing
 * input always degrades to a safe default, never a thrown error.
 */

import type { RawSearchParams } from "./types";

/** Next.js resolves a repeated query key to an array — this project's convention throughout is "first value wins". */
export function firstQueryValue(raw: string | string[] | undefined): string | undefined {
  return Array.isArray(raw) ? raw[0] : raw;
}

const DEFAULT_MAX_PAGE = 100_000;

/**
 * A positive integer page number, or 1 for anything missing/non-numeric/
 * non-positive. Does not know about a result set's true `totalPages` — the
 * query layer is responsible for clamping to that once it knows it (same
 * split every existing admin filter module already uses). `maxPage` is a
 * defensive upper bound only (guards against something like `?page=1e30`
 * reaching arithmetic downstream), deliberately far above any real
 * pagination depth.
 */
export function parsePage(raw: string | string[] | undefined, maxPage = DEFAULT_MAX_PAGE): number {
  const value = firstQueryValue(raw);
  const parsed = value === undefined ? NaN : Number(value);

  if (!Number.isInteger(parsed) || parsed < 1) {
    return 1;
  }

  return Math.min(parsed, maxPage);
}

/**
 * One of `allowedSizes`, or `fallback` when missing/invalid/not allowed —
 * never an arbitrary admin-supplied page size (that would let a single
 * request demand an unbounded `?pageSize=999999` row fetch). `allowedSizes`
 * is the page's own explicit allowlist, e.g. `[25, 50, 100]`.
 */
export function parsePageSize(
  raw: string | string[] | undefined,
  allowedSizes: readonly number[],
  fallback: number
): number {
  const value = firstQueryValue(raw);

  if (value === undefined) {
    return fallback;
  }

  const parsed = Number(value);

  return Number.isInteger(parsed) && allowedSizes.includes(parsed) ? parsed : fallback;
}

const DEFAULT_MAX_SEARCH_LENGTH = 100;

/**
 * A trimmed, whitespace-collapsed search string, capped at `maxLength`
 * (default 100 — generous for any legitimate admin search, short enough to
 * keep a downstream `.ilike()` pattern cheap). Missing input becomes `""`
 * (meaning "no search"), never `undefined` — every caller can treat the
 * return value uniformly.
 */
export function parseSearchQuery(raw: string | string[] | undefined, maxLength = DEFAULT_MAX_SEARCH_LENGTH): string {
  const value = firstQueryValue(raw);

  if (value === undefined) {
    return "";
  }

  return value.trim().replace(/\s+/g, " ").slice(0, maxLength);
}

/**
 * A trimmed, non-empty slug/identifier, or `undefined` for "no filter" —
 * shared shape for a marketplace/category/source slug filter. Not validated
 * against a known list here: an unrecognized slug is the query layer's
 * concern (it simply matches zero rows), matching every existing admin
 * filter module's own documented rule.
 */
export function parseOptionalSlug(raw: string | string[] | undefined): string | undefined {
  const value = firstQueryValue(raw)?.trim();

  return value && value.length > 0 ? value : undefined;
}

/**
 * One of `allowedValues`, or `fallback` for anything missing/unrecognized.
 * The one function every enum-shaped filter (status, marketplace-agnostic
 * filters, sort key, ...) should go through — an admin-supplied value is
 * NEVER trusted past this allowlist check, which is what makes it safe to
 * later pass the result straight into a Supabase `.eq()`/`.order()` call.
 */
export function parseEnumFilter<T extends string>(
  raw: string | string[] | undefined,
  allowedValues: readonly T[],
  fallback: T
): T {
  const value = firstQueryValue(raw);

  return value !== undefined && (allowedValues as readonly string[]).includes(value) ? (value as T) : fallback;
}

/**
 * Same allowlist mechanism as parseEnumFilter, named separately for call-site
 * clarity: this is specifically for mapping a `sortKey` query value to a
 * known, safe application/database field — NEVER an arbitrary column name
 * taken from user input. A caller still owns its own `sortKey -> ORDER BY
 * column` switch/map; this only guarantees the key reaching that map is one
 * of the ones it actually knows about.
 */
export function parseSortKey<T extends string>(
  raw: string | string[] | undefined,
  allowedKeys: readonly T[],
  fallback: T
): T {
  return parseEnumFilter(raw, allowedKeys, fallback);
}

export type SortDirection = "asc" | "desc";
const SORT_DIRECTIONS: readonly SortDirection[] = ["asc", "desc"];

/** "asc" | "desc", or `fallback` (default "desc") for anything else. */
export function parseSortDirection(raw: string | string[] | undefined, fallback: SortDirection = "desc"): SortDirection {
  return parseEnumFilter(raw, SORT_DIRECTIONS, fallback);
}
