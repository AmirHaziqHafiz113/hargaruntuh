/**
 * Web-crawl normalization: RetailerCatalogItem + PriceObservation
 * (types.ts) -> NormalizedListing (src/ingestion/types.ts) — layer B/C ->
 * D, same split src/ingestion/adapters/shopee-my/normalize.ts already
 * establishes for a provider-neutral adapter.
 *
 * Deliberately does no business-rule validation of its own (price >= 0,
 * well-formedness of a URL taken as-is) — that stays validateListing()'s
 * job (src/ingestion/validation.ts), the same "adapter translates, engine
 * validates" split every other adapter in this codebase follows.
 *
 * `categorySlug` and `description` are deliberately left unset:
 * RetailerCatalogItem.category is free text with no Cheapskit category
 * vocabulary to map it against yet, and extract.ts never produces a
 * description at all.
 *
 * task item 17: NormalizedListing itself is NOT weakened — `currentPrice`
 * stays a required number there. This function stays TOTAL by returning
 * `null` when the given PriceObservation has no observable price, rather
 * than by relaxing the existing ingestion contract. Callers (collector.ts)
 * are expected to check `price.priceObservable` before calling this at
 * all, so a real product with no current price never even reaches
 * validateListing() to be rejected there — it is a `null` here instead.
 */

import type { NormalizedListing } from "../../types";
import type { PriceObservation, RetailerCatalogItem } from "./types";

export interface WebCrawlNormalizeContext {
  /** Must match an existing `marketplaces.slug` — the retailer's own marketplace row created during Phase 1 onboarding. */
  marketplaceSlug: string;
  /** The retailer's display name — every product from this source shares the same merchant row (task item 9). */
  merchantName: string;
  merchantStoreUrl?: string;
}

/** Returns null when `price.currentPrice` is null — a product with no observable price has no valid NormalizedListing to produce, by design (see this module's own doc). */
export function normalizeRetailerCatalogItem(
  item: RetailerCatalogItem,
  price: PriceObservation,
  context: WebCrawlNormalizeContext
): NormalizedListing | null {
  if (price.currentPrice === null) {
    return null;
  }

  const listing: NormalizedListing = {
    marketplaceSlug: context.marketplaceSlug,
    externalProductId: item.externalProductId,
    title: item.title,

    externalMerchantId: item.externalMerchantId,
    merchantName: context.merchantName,

    currentPrice: price.currentPrice,
    currency: price.currency,
    productUrl: item.productUrl,
  };

  if (item.externalVariantId !== null) {
    listing.externalVariantId = item.externalVariantId;
  }

  if (context.merchantStoreUrl !== undefined) {
    listing.merchantStoreUrl = context.merchantStoreUrl;
  }

  if (item.brand !== null) {
    listing.brand = item.brand;
  }

  if (price.referencePrice !== null) {
    listing.originalPrice = price.referencePrice;
  }

  if (item.imageUrl !== null) {
    listing.imageUrl = item.imageUrl;
  }

  if (item.availability !== "unknown") {
    listing.stockStatus = item.availability;
  }

  return listing;
}
