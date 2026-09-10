/**
 * Pure selection logic for the product page's "Related Products" section
 * (SEO/organic-discovery readiness task, sections 7/8/9 — internal linking
 * between a product and other currently deal-qualifying products in the
 * same category, including as a "current alternative" when this product's
 * own deal has expired). No database, no AI — the caller
 * (src/app/(public)/products/[slug]/page.tsx) already fetched a real,
 * deal-qualifying candidate set via getPublicProductsPage
 * (src/lib/products/public-product-catalog.ts); this only excludes the
 * current product and bounds the result.
 */

import type { ProductSearchResultItem } from "./types";

export const RELATED_PRODUCTS_LIMIT = 4;

/** Excludes `excludeProductId` (the product page itself must never "relate" to itself) and caps at `limit`, preserving the caller's own ranking order (best-deal first, by default). */
export function selectRelatedProducts(
  candidates: readonly ProductSearchResultItem[],
  excludeProductId: string,
  limit: number = RELATED_PRODUCTS_LIMIT
): ProductSearchResultItem[] {
  return candidates.filter((item) => item.productId !== excludeProductId).slice(0, limit);
}
