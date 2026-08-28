/**
 * Response mapping — the layer between the Shopee Affiliate operations
 * (operations/*.ts) and Cheapskit's EXISTING, already-shipped
 * ShopeeCatalogItem contract (../../types.ts). This is the last
 * Shopee-specific layer before the codebase's existing normalizer
 * (../../normalize.ts, mapShopeeItemToListing) takes over — nothing past
 * this file needs to change once Shopee's real schema is confirmed; only
 * the PROVISIONAL response shapes in operations/*.ts and the field
 * assignments below do.
 *
 * Deliberately does no business-rule validation of its own (price
 * well-formedness, URL validity, rating range) — same "adapter translates,
 * engine validates" split every other Shopee mapping step in this codebase
 * already follows (see normalize.ts's own doc). A malformed value Shopee
 * itself supplied is passed through unchanged; mapShopeeItemToListing +
 * validateListing (the EXISTING, unmodified pipeline) reject it properly
 * downstream.
 */

import type { ShopeeCatalogItem } from "../../types";
import type { GenerateAffiliateLinkResponse } from "./operations/affiliate-link";
import type { ProductOfferQueryResponseNode } from "./operations/product-offer-query";

/** `unknown`/`null` -> undefined, matching ShopeeCatalogItem's own "absent, never guessed" convention for optional fields. */
function toOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Coerces a PROVISIONAL node's rating/reviewCount-style field to a number,
 * INCLUDING an unparseable value becoming `NaN` rather than being dropped
 * — the same convention price.ts (../../price.ts) already uses for
 * currentPrice/originalPrice, so an unparseable value surfaces as a normal
 * validateListing() issue downstream instead of silently vanishing.
 */
function toOptionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value === "number") {
    return value;
  }

  return Number(value);
}

/**
 * Maps ONE provisional product-offer/lookup node to ShopeeCatalogItem.
 * `productUrl` is left undefined — this provisional response shape has no
 * confirmed field for it, and the EXISTING normalizer
 * (mapShopeeItemToListing, ../../normalize.ts) already constructs Shopee's
 * canonical product URL from shopId/itemId/title when one isn't supplied,
 * so nothing is lost by not guessing one here.
 *
 * `affiliateUrl` is populated from the node's own `offerLink` ONLY when
 * the offer-query response actually included one — never fabricated, and
 * never filled in from the separate generateAffiliateLink operation
 * automatically (see mergeAffiliateLink below for that, applied only when
 * a caller explicitly chooses to).
 */
export function mapProductNodeToShopeeCatalogItem(node: ProductOfferQueryResponseNode): ShopeeCatalogItem {
  return {
    itemId: node.itemId,
    shopId: node.shopId,
    title: node.productName,
    shopName: node.shopName,
    currentPrice: node.price,
    originalPrice: node.priceBeforeDiscount,
    imageUrl: toOptionalString(node.imageUrl),
    affiliateUrl: toOptionalString(node.offerLink),
    category: toOptionalString(node.productCatId),
    rating: toOptionalNumber(node.ratingStar),
    reviewCount: toOptionalNumber(node.reviewCount),
  };
}

/**
 * Applies a separately-generated affiliate short link (operations/affiliate-link.ts)
 * onto an already-mapped item — pure data merge, no network, no mutation of
 * the input. Overwrites any `affiliateUrl` the item already had, since a
 * link generated on demand for THIS item is more specific than whatever
 * (if anything) an offer-query response happened to include.
 */
export function applyAffiliateLink(
  item: ShopeeCatalogItem,
  link: GenerateAffiliateLinkResponse
): ShopeeCatalogItem {
  return { ...item, affiliateUrl: link.shortLink };
}
