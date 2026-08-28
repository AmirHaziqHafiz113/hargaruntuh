import { describe, expect, it } from "vitest";

import { validateListing } from "../../../../validation";
import { mapShopeeItemToListing } from "../../normalize";
import { SYNTHETIC_GENERATE_AFFILIATE_LINK_RESPONSE } from "./fixtures/affiliate-link.synthetic";
import { SYNTHETIC_PRODUCT_OFFER_QUERY_RESPONSE } from "./fixtures/product-offer-query.synthetic";
import { applyAffiliateLink, mapProductNodeToShopeeCatalogItem } from "./mapping";

const SYNTHETIC_NODE = SYNTHETIC_PRODUCT_OFFER_QUERY_RESPONSE.data.productOfferQuery.nodes[0];
const SYNTHETIC_NODE_MINIMAL = SYNTHETIC_PRODUCT_OFFER_QUERY_RESPONSE.data.productOfferQuery.nodes[1];

describe("mapProductNodeToShopeeCatalogItem — field mapping", () => {
  it("maps every present field onto the matching ShopeeCatalogItem field", () => {
    const item = mapProductNodeToShopeeCatalogItem(SYNTHETIC_NODE);

    expect(item).toEqual({
      itemId: "998877",
      shopId: "112233",
      title: "Synthetic Wireless Earbuds",
      shopName: "Synthetic Test Store",
      currentPrice: "129.90",
      originalPrice: "249.00",
      imageUrl: "https://example.invalid/synthetic-earbuds.jpg",
      affiliateUrl: "https://s.example.invalid/synthetic-aff-abc123",
      category: "electronics",
      rating: 4.7,
      reviewCount: 1284,
    });
  });

  it("leaves optional fields undefined when the node doesn't have them, never guessing a value", () => {
    const item = mapProductNodeToShopeeCatalogItem(SYNTHETIC_NODE_MINIMAL);

    expect(item.imageUrl).toBeUndefined();
    expect(item.affiliateUrl).toBeUndefined();
    expect(item.category).toBeUndefined();
    expect(item.rating).toBeUndefined();
    expect(item.reviewCount).toBeUndefined();
    expect(item.originalPrice).toBeUndefined();
    // productUrl is always left for the existing normalizer to construct — see mapping.ts's own doc.
    expect(item.productUrl).toBeUndefined();
  });

  it("passes currentPrice through unconverted — parsing is the EXISTING normalizer's job (../../price.ts)", () => {
    const item = mapProductNodeToShopeeCatalogItem({ ...SYNTHETIC_NODE, price: "RM 1,299.00" });

    expect(item.currentPrice).toBe("RM 1,299.00");
  });

  it("coerces a string rating to a number, turning an unparseable value into NaN rather than dropping it", () => {
    const item = mapProductNodeToShopeeCatalogItem({ ...SYNTHETIC_NODE, ratingStar: "not-a-number" });

    expect(Number.isNaN(item.rating)).toBe(true);
  });
});

describe("applyAffiliateLink", () => {
  it("overwrites affiliateUrl with the generated short link", () => {
    const item = mapProductNodeToShopeeCatalogItem(SYNTHETIC_NODE);
    const withLink = applyAffiliateLink(item, SYNTHETIC_GENERATE_AFFILIATE_LINK_RESPONSE.data.generateShortLink);

    expect(withLink.affiliateUrl).toBe("https://s.example.invalid/synthetic-short-link-xyz");
    // Every other field is untouched.
    expect(withLink.itemId).toBe(item.itemId);
    expect(withLink.title).toBe(item.title);
  });

  it("does not mutate the original item", () => {
    const item = mapProductNodeToShopeeCatalogItem(SYNTHETIC_NODE);
    const original = { ...item };

    applyAffiliateLink(item, SYNTHETIC_GENERATE_AFFILIATE_LINK_RESPONSE.data.generateShortLink);

    expect(item).toEqual(original);
  });
});

describe("mapProductNodeToShopeeCatalogItem — feeds the EXISTING Shopee normalizer/validator unchanged", () => {
  it("produces a ShopeeCatalogItem the existing mapShopeeItemToListing() accepts and validateListing() approves", () => {
    const item = mapProductNodeToShopeeCatalogItem(SYNTHETIC_NODE);
    const listing = mapShopeeItemToListing(item);

    expect(listing.marketplaceSlug).toBe("shopee");
    expect(listing.externalProductId).toBe("998877");
    expect(listing.externalMerchantId).toBe("112233");
    expect(listing.title).toBe("Synthetic Wireless Earbuds");

    const result = validateListing(listing);
    expect(result.ok).toBe(true);
  });

  it("still passes validation for the minimal node (fewer optional fields)", () => {
    const item = mapProductNodeToShopeeCatalogItem(SYNTHETIC_NODE_MINIMAL);
    const listing = mapShopeeItemToListing(item);

    expect(validateListing(listing).ok).toBe(true);
    // No productUrl was supplied — the existing normalizer must have built its own canonical one.
    expect(listing.productUrl).toContain("shopee.com.my");
  });

  it("a malformed price surfaces as a validateListing() issue, never a crash or silent drop", () => {
    const item = mapProductNodeToShopeeCatalogItem({ ...SYNTHETIC_NODE, price: "call for price" });
    const listing = mapShopeeItemToListing(item);
    const result = validateListing(listing);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((issue) => issue.field === "currentPrice")).toBe(true);
    }
  });
});
