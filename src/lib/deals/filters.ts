/**
 * Turns raw, untrusted `searchParams` into a fully validated
 * `PublicDealFilters`. Pure — no database, no Next.js types — so it can be
 * reasoned about independently of the route that calls it.
 *
 * Nothing here ever throws or produces NaN/Infinity: a value that can't be
 * made safe is simply dropped (the filter doesn't apply), never passed
 * through raw.
 */

import {
  DEAL_SORT_MODES,
  DEFAULT_DEAL_SORT,
  type DealSortMode,
  type PublicDealFilters,
} from "./types";

const MIN_DISCOUNT_PERCENT = 0;
const MAX_DISCOUNT_PERCENT = 100;

/** The shape Next.js resolves `searchParams` to — one value, many, or absent per key. */
export type RawSearchParams = Record<string, string | string[] | undefined>;

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Trimmed, non-empty string, or undefined — used for slug-shaped filters. */
function readSlug(raw: string | string[] | undefined): string | undefined {
  const value = firstValue(raw)?.trim();

  return value && value.length > 0 ? value : undefined;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * A finite number, or undefined when the raw value is missing or not a
 * parseable number at all — this is the "safely ignored" half of the task's
 * "safely ignored or normalized" rule. Range clamping happens separately,
 * per field, since the valid ranges differ.
 */
function readFiniteNumber(raw: string | string[] | undefined): number | undefined {
  const value = firstValue(raw);

  if (value === undefined) {
    return undefined;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : undefined;
}

function readMinDiscount(raw: string | string[] | undefined): number | undefined {
  const parsed = readFiniteNumber(raw);

  return parsed === undefined
    ? undefined
    : clamp(parsed, MIN_DISCOUNT_PERCENT, MAX_DISCOUNT_PERCENT);
}

/** Non-negative, finite — negative values are normalized up to 0 rather than dropped. */
function readNonNegativePrice(raw: string | string[] | undefined): number | undefined {
  const parsed = readFiniteNumber(raw);

  return parsed === undefined ? undefined : Math.max(parsed, 0);
}

function readSort(raw: string | string[] | undefined): DealSortMode {
  const value = firstValue(raw);

  return (DEAL_SORT_MODES as readonly string[]).includes(value ?? "")
    ? (value as DealSortMode)
    : DEFAULT_DEAL_SORT;
}

/** A positive integer, or 1. Does not know about `totalPages` — the query layer clamps that. */
function readPage(raw: string | string[] | undefined): number {
  const value = firstValue(raw);
  const parsed = value === undefined ? NaN : Number(value);

  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
}

/**
 * Builds an href for a different page on the given deal-browsing route,
 * preserving every other currently active query parameter — via
 * `URLSearchParams`, never manual string concatenation. `page` itself is
 * omitted from the input params (the `page` argument controls it explicitly)
 * and only written back for page > 1, so the first page keeps a clean,
 * canonical URL without a redundant `page=1`.
 *
 * `basePath` defaults to `/deals` so every existing call site (the /deals
 * browse page) keeps working unchanged; /category/[slug] and
 * /marketplace/[slug] pass their own route path.
 */
export function buildDealsPageHref(
  currentSearchParams: RawSearchParams,
  page: number,
  basePath = "/deals"
): string {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(currentSearchParams)) {
    if (key === "page") {
      continue;
    }

    const single = firstValue(value);

    if (single !== undefined && single.length > 0) {
      params.set(key, single);
    }
  }

  if (page > 1) {
    params.set("page", String(page));
  }

  const query = params.toString();

  return query.length > 0 ? `${basePath}?${query}` : basePath;
}

/**
 * Parses one query-string object into a safe `PublicDealFilters`.
 *
 * Marketplace/category slugs are trimmed but otherwise passed through
 * unvalidated against a known list on purpose: an unrecognized slug simply
 * matches zero rows at the database, which is already a normal, graceful
 * "no results" outcome (see getPublicDealsPage) — there is no separate list
 * to keep in sync here.
 */
export function parseDealFilters(searchParams: RawSearchParams): PublicDealFilters {
  const minPrice = readNonNegativePrice(searchParams.minPrice);
  const maxPriceRaw = readNonNegativePrice(searchParams.maxPrice);

  // "if min > max, handle gracefully": swapping honors the user's evident
  // intent (a range) rather than silently dropping a filter or returning an
  // always-empty result.
  const [normalizedMinPrice, normalizedMaxPrice] =
    minPrice !== undefined && maxPriceRaw !== undefined && minPrice > maxPriceRaw
      ? [maxPriceRaw, minPrice]
      : [minPrice, maxPriceRaw];

  return {
    marketplaceSlug: readSlug(searchParams.marketplace),
    categorySlug: readSlug(searchParams.category),
    minDiscount: readMinDiscount(searchParams.minDiscount),
    minPrice: normalizedMinPrice,
    maxPrice: normalizedMaxPrice,
    sort: readSort(searchParams.sort),
    page: readPage(searchParams.page),
  };
}
