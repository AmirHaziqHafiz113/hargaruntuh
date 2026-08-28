/**
 * Shared query-string building/preservation for admin list pages — the
 * general-purpose version of src/lib/deals/filters.ts's buildDealsPageHref
 * (which hardcodes the `page` param name and a `/deals`-shaped basePath).
 * Existing admin pages keep using their own established pagination
 * component (DealPagination, itself built on buildDealsPageHref) rather
 * than being migrated to this — this exists for NEW admin UI (starting with
 * /admin/analytics) that needs to preserve/override more than just `page`
 * (e.g. changing `sort` while keeping every filter, or changing a date
 * range and resetting `page` back to 1 at the same time).
 */

import type { RawSearchParams } from "./types";

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Builds `basePath?query` from `currentParams`, with `overrides` applied on
 * top (a key set to `undefined` in `overrides` removes it from the URL
 * entirely, rather than writing the literal string "undefined"). Array
 * values in `currentParams` collapse to their first entry, matching every
 * other admin query parser in this codebase.
 *
 * Does not special-case `page` the way buildDealsPageHref does — pass
 * `{ page: undefined }` in `overrides` explicitly (e.g. whenever a filter
 * change should reset pagination back to page 1).
 */
export function buildAdminQueryHref(
  basePath: string,
  currentParams: RawSearchParams,
  overrides: Record<string, string | number | undefined> = {}
): string {
  const merged = new Map<string, string>();

  for (const [key, value] of Object.entries(currentParams)) {
    const single = firstValue(value);

    if (single !== undefined && single.length > 0) {
      merged.set(key, single);
    }
  }

  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      merged.delete(key);
    } else {
      merged.set(key, String(value));
    }
  }

  const params = new URLSearchParams();

  for (const [key, value] of merged) {
    params.set(key, value);
  }

  const query = params.toString();

  return query.length > 0 ? `${basePath}?${query}` : basePath;
}
