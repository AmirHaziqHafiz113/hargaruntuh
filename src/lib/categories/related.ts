/**
 * Pure "related categories" selection for /category/[slug] — internal
 * linking cross-navigation (SEO/organic-discovery readiness task, section
 * 6/9: "links to related categories where sensible"). No database, no AI:
 * `categories` (src/config/categories.ts) is a small, static, flat list —
 * there is no parent/child hierarchy to rank by (every seeded category is
 * top-level) — so "related" here means every OTHER known category, in
 * deterministic config order, bounded to a reasonable display count.
 */

import { categories } from "@/config/categories";
import type { Category } from "@/types";

export const RELATED_CATEGORIES_LIMIT = 6;

/** Every category except `currentSlug`, in config order, capped at `limit`. */
export function selectRelatedCategories(currentSlug: string, limit: number = RELATED_CATEGORIES_LIMIT): Category[] {
  return categories.filter((category) => category.slug !== currentSlug).slice(0, limit);
}
