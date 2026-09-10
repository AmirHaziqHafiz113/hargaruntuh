/**
 * Pure selection logic for the product page's "Related Products" section.
 * No database, no AI — the caller (src/app/(public)/products/[slug]/page.tsx)
 * already fetches two bounded, real candidate pools via getPublicProductsPage
 * (src/lib/products/public-product-catalog.ts): one scoped to the current
 * product's own category, one unscoped (global) as a fallback. This module
 * only selects/shuffles/bounds from those already-fetched, already-eligible
 * pools — every existing public eligibility rule (active status, at least
 * one active listing with an active deal) is already enforced by that
 * query, never re-implemented here.
 *
 * -----------------------------------------------------------------------------
 * Category-first randomization (UX pass, section 4)
 * -----------------------------------------------------------------------------
 * 1. Exclude the current product.
 * 2. Randomize the SAME-CATEGORY pool's order (Fisher-Yates) and take up to
 *    `limit`.
 * 3. If that's not enough, fill the remaining slots with a randomized
 *    selection from the fallback (other-category) pool — never duplicating
 *    a product already selected, and never re-using a same-category
 *    product a second time.
 *
 * Both candidate pools are already bounded by getPublicProductsPage's own
 * CATALOG_PAGE_SIZE (24) — this deliberately shuffles a small, already
 * -fetched, in-memory array rather than issuing an `ORDER BY random()`
 * query against the database, per the task's own "use a bounded candidate
 * pool and server-side shuffle" instruction.
 */

import type { ProductSearchResultItem } from "./types";

export const RELATED_PRODUCTS_LIMIT = 4;

/**
 * Fisher-Yates shuffle — unbiased, O(n), never mutates its input. `random`
 * is injectable (defaults to `Math.random`) purely so tests can supply a
 * deterministic sequence; production always uses the real
 * `Math.random`, which is what gives "reasonable variation between
 * requests" (task's own phrase) — a different visitor (or the same visitor
 * on a later request) sees a different order/selection.
 */
export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const result = [...items];

  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));

    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

/**
 * Selects up to `limit` related products: same-category candidates first
 * (randomized), then a randomized fill from `fallbackCandidates` — genuinely
 * OTHER categories only (a fallback candidate sharing `currentCategorySlug`
 * is skipped, since it either already had its chance in `sameCategoryCandidates`
 * or doesn't belong in a "fill from other categories" pool) — when the
 * same-category pool alone isn't enough. Never duplicates a product,
 * never includes the current product itself.
 */
export function selectRelatedProducts(
  sameCategoryCandidates: readonly ProductSearchResultItem[],
  fallbackCandidates: readonly ProductSearchResultItem[],
  currentProductId: string,
  currentCategorySlug: string | null,
  limit: number = RELATED_PRODUCTS_LIMIT,
  random: () => number = Math.random
): ProductSearchResultItem[] {
  const sameCategoryPool = sameCategoryCandidates.filter((item) => item.productId !== currentProductId);
  const selected = shuffle(sameCategoryPool, random).slice(0, limit);

  if (selected.length >= limit) {
    return selected;
  }

  const selectedIds = new Set(selected.map((item) => item.productId));
  const fallbackPool = fallbackCandidates.filter(
    (item) =>
      item.productId !== currentProductId &&
      !selectedIds.has(item.productId) &&
      (currentCategorySlug === null || item.categorySlug !== currentCategorySlug)
  );
  const remaining = limit - selected.length;

  return [...selected, ...shuffle(fallbackPool, random).slice(0, remaining)];
}
