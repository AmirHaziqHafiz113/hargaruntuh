/**
 * Best-effort mapping from Shopee's own category LABEL/id to one of
 * Cheapskit's known category slugs (src/config/categories.ts).
 *
 * Thin re-export of the shared resolver's label-normalization logic
 * (src/ingestion/category-resolver.ts's `normalizeSourceCategoryLabel`) —
 * kept here under its original name/signature so existing callers
 * (adapters/shopee-my/normalize.ts, which maps the bulk feed/API's real
 * `category`/`productCatId` field) never had to change. This function is
 * for a genuine category LABEL ("Home Appliances"), never a product TITLE
 * ("Toshiba QLED TV") — for a title, use
 * category-resolver.ts's `classifyProductTitleCategory` instead.
 */

import { normalizeSourceCategoryLabel } from "@/ingestion/category-resolver";
import type { CategorySlug } from "@/types";

export function mapShopeeCategoryToSlug(raw: string | undefined): CategorySlug | undefined {
  return normalizeSourceCategoryLabel(raw);
}
