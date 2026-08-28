/**
 * Shopee-specific normalization: ShopeeCatalogItem (types.ts) ->
 * NormalizedListing (src/ingestion/types.ts) — layer B -> C, see the module
 * doc on types.ts.
 *
 * Deliberately does no business-rule validation of its own (price >= 0,
 * rating <= 5, well-formedness of a URL taken as-is from the item) — that
 * stays validateListing()'s job (src/ingestion/validation.ts), the same
 * "adapter translates, engine validates" split every other adapter in this
 * codebase already follows (see local-fixture-adapter.ts's own doc comment).
 * A malformed value that Shopee itself supplied (a broken imageUrl, an
 * unparseable price) is passed through unchanged and rejected downstream
 * with a proper, diagnosable validation issue — never silently dropped.
 *
 * The one exception is productUrl: when the item does not already carry
 * one, this function CONSTRUCTS Shopee's canonical URL from
 * shopId/itemId/title, and that construction is validated at build time
 * (buildShopeeProductUrl, url.ts) — a malformed result there would be this
 * adapter's own bug, not an upstream data quality issue for the engine to
 * report.
 *
 * Known, deliberate gap: ShopeeCatalogItem.soldCount has no home in
 * NormalizedListing today (Cheapskit's generic contract has no "units sold"
 * column, only reviewCount) — soldCount is simply not propagated. Folding it
 * into reviewCount would misrepresent what that field means; adding a new
 * generic column is a cross-cutting engine change outside this phase's scope
 * (see the task this shipped under). Likewise sourceTimestamp is
 * provider/diagnostic metadata only — the engine stamps its own
 * first_seen_at/last_seen_at at persist time and does not consume it.
 */

import type { NormalizedListing } from "../../types";
import { mapShopeeCategoryToSlug } from "./category-map";
import { parseMyrAmount, parseOptionalMyrAmount } from "./price";
import type { ShopeeCatalogItem } from "./types";
import { buildShopeeProductUrl } from "./url";

const MYR_CURRENCY = "MYR";

/**
 * Coerces a required Shopee identity field (itemId/shopId) to a stable,
 * trimmed string. Accepts a finite number too — some providers represent
 * these ids numerically — but never silently invents one. Throws (which the
 * ingestion engine records as `normalize_failed`) only for the two fields
 * with no reasonable fallback: without a usable itemId AND shopId, this item
 * has no stable identity at all, so there is nothing meaningful to reject
 * further downstream either.
 */
function stableId(raw: unknown, field: string): string {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return String(raw);
  }

  if (typeof raw === "string" && raw.trim().length > 0) {
    return raw.trim();
  }

  throw new Error(`Shopee item is missing a usable ${field}`);
}

function optionalTrimmed(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined;
  }

  const trimmed = raw.trim();

  return trimmed.length > 0 ? trimmed : undefined;
}

export function mapShopeeItemToListing(item: ShopeeCatalogItem): NormalizedListing {
  const itemId = stableId(item.itemId, "itemId");
  const shopId = stableId(item.shopId, "shopId");

  const suppliedProductUrl = optionalTrimmed(item.productUrl);
  const productUrl =
    suppliedProductUrl ?? buildShopeeProductUrl({ shopId, itemId, title: item.title });

  return {
    marketplaceSlug: "shopee",
    externalProductId: itemId,
    // Left undefined when the item has no variant concept: the generic
    // engine normalizes a missing/blank variant id to DEFAULT_VARIANT_ID
    // itself (src/ingestion/validation.ts) rather than this adapter guessing
    // — same convention as local-fixture-adapter.ts.
    externalVariantId: item.modelId,
    title: item.title,

    externalMerchantId: shopId,
    merchantName: item.shopName,

    categorySlug: mapShopeeCategoryToSlug(item.category),

    currentPrice: parseMyrAmount(item.currentPrice),
    originalPrice: parseOptionalMyrAmount(item.originalPrice),
    currency: MYR_CURRENCY,
    productUrl,
    affiliateUrl: item.affiliateUrl,
    imageUrl: item.imageUrl,
    stockStatus: item.stockStatus,
    rating: item.rating,
    reviewCount: item.reviewCount,
  };
}
