import { describe, expect, it } from "vitest";

import { validateListing } from "../../validation";
import { normalizeRetailerCatalogItem } from "./normalize";
import type { PriceObservation, RetailerCatalogItem } from "./types";

const CONTEXT = { marketplaceSlug: "example-retailer", merchantName: "Example Retailer" };

function item(overrides: Partial<RetailerCatalogItem> = {}): RetailerCatalogItem {
  return {
    externalProductId: "SKU-1",
    externalVariantId: null,
    externalMerchantId: "example-retailer",
    title: "Wireless Mouse",
    productUrl: "https://www.example.com/product/wireless-mouse",
    imageUrl: null,
    sku: "SKU-1",
    availability: "unknown",
    brand: null,
    category: null,
    extractionMethod: "json-ld",
    ...overrides,
  };
}

function price(overrides: Partial<PriceObservation> = {}): PriceObservation {
  return {
    status: "observable",
    priceObservable: true,
    currentPrice: 99,
    referencePrice: null,
    currency: "MYR",
    priceReason: "A valid current price was found from structured evidence",
    currentPriceEvidence: null,
    referencePriceEvidence: null,
    ...overrides,
  };
}

describe("normalizeRetailerCatalogItem", () => {
  it("maps a complete item + price to a valid NormalizedListing", () => {
    const listing = normalizeRetailerCatalogItem(
      item({ brand: "Acme", imageUrl: "https://www.example.com/img.jpg", availability: "in_stock" }),
      price({ referencePrice: 129 }),
      CONTEXT
    );

    expect(listing).toMatchObject({
      marketplaceSlug: "example-retailer",
      externalProductId: "SKU-1",
      title: "Wireless Mouse",
      externalMerchantId: "example-retailer",
      merchantName: "Example Retailer",
      currentPrice: 99,
      originalPrice: 129,
      currency: "MYR",
      productUrl: "https://www.example.com/product/wireless-mouse",
      brand: "Acme",
      imageUrl: "https://www.example.com/img.jpg",
      stockStatus: "in_stock",
    });
  });

  it("omits optional fields entirely when the source item has none, rather than sending null", () => {
    const listing = normalizeRetailerCatalogItem(item(), price(), CONTEXT);

    expect(listing).not.toHaveProperty("originalPrice");
    expect(listing).not.toHaveProperty("brand");
    expect(listing).not.toHaveProperty("imageUrl");
    expect(listing).not.toHaveProperty("stockStatus");
  });

  it("returns null when the price is not observable — never fabricates a listing with no price (task item 17)", () => {
    const listing = normalizeRetailerCatalogItem(item(), price({ status: "unavailable", priceObservable: false, currentPrice: null }), CONTEXT);

    expect(listing).toBeNull();
  });

  it("passes validateListing() for a well-formed item + observable price", () => {
    const listing = normalizeRetailerCatalogItem(item(), price(), CONTEXT);

    expect(listing).not.toBeNull();
    expect(listing && validateListing(listing).ok).toBe(true);
  });

  it("is rejected by the EXISTING validateListing() when the price is negative", () => {
    // A negative "price" would never actually come from assessPriceObservability
    // (parseMoneyAmount already rejects negatives) — this proves the EXISTING
    // downstream safety net still catches a malformed value regardless.
    const listing = normalizeRetailerCatalogItem(item(), price({ currentPrice: -5 }), CONTEXT);
    const result = listing && validateListing(listing);

    expect(result && !result.ok).toBe(true);
  });

  it("is rejected by validateListing() when the productUrl is not http(s)", () => {
    const listing = normalizeRetailerCatalogItem(item({ productUrl: "ftp://www.example.com/x" }), price(), CONTEXT);
    const result = listing && validateListing(listing);

    expect(result && !result.ok).toBe(true);
  });

  it("still produces a valid listing when the item is out of stock but a price is observable (task item 9 — out-of-stock + price may ingest)", () => {
    const listing = normalizeRetailerCatalogItem(item({ availability: "out_of_stock" }), price(), CONTEXT);

    expect(listing).not.toBeNull();
    expect(listing).toMatchObject({ stockStatus: "out_of_stock", currentPrice: 99 });
    expect(listing && validateListing(listing).ok).toBe(true);
  });

  it("omits stockStatus when availability is unknown", () => {
    const listing = normalizeRetailerCatalogItem(item({ availability: "unknown" }), price(), CONTEXT);

    expect(listing).not.toHaveProperty("stockStatus");
  });
});
