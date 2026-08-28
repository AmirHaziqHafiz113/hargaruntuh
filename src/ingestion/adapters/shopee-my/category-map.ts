/**
 * Best-effort mapping from Shopee's own category label/id to one of
 * Cheapskit's known category slugs (src/config/categories.ts).
 *
 * Deliberately small and keyword-based rather than a full taxonomy mirror:
 * Shopee's real category tree is provider/API-version-specific and unknown
 * until a real ShopeeCatalogProvider exists (see types.ts). An unmapped or
 * unrecognized value returns `undefined`, which the generic ingestion engine
 * already treats as "no category" rather than rejecting the listing over it
 * (src/ingestion/ingest.ts: an unknown categorySlug is stored as null, never
 * an error) — so an incomplete mapping here degrades gracefully.
 */

import { isKnownCategorySlug } from "@/config/categories";
import type { CategorySlug } from "@/types";

const KEYWORD_MAP: ReadonlyArray<readonly [RegExp, CategorySlug]> = [
  [/electronic|phone|laptop|gadget|computer|handphone/i, "electronics"],
  [/home|living|furniture|kitchen|dapur/i, "home-living"],
  [/beauty|skincare|makeup|cosmetic/i, "beauty"],
  [/fashion|cloth|apparel|shoe|bag/i, "fashion"],
  [/gaming|\bgame\b|console/i, "gaming"],
  [/appliance/i, "appliances"],
  [/\bbaby\b|\bkids?\b|\btoy\b/i, "baby-kids"],
  [/automotive|\bcar\b|\bmotor\b/i, "automotive"],
];

/**
 * Maps a raw Shopee category value to a Cheapskit `CategorySlug`, or
 * `undefined` when it cannot be confidently mapped. Tries an exact match
 * against Cheapskit's own known slugs first (in case a provider already
 * speaks Cheapskit's vocabulary), then falls back to a keyword guess.
 */
export function mapShopeeCategoryToSlug(raw: string | undefined): CategorySlug | undefined {
  if (raw === undefined) {
    return undefined;
  }

  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return undefined;
  }

  if (isKnownCategorySlug(trimmed)) {
    return trimmed;
  }

  return KEYWORD_MAP.find(([pattern]) => pattern.test(trimmed))?.[1];
}
