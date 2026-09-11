import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeCatalog } from "./test-support/fake-supabase-catalog";

/**
 * Production-safety hardening pass — proves the core Cheapskit invariant
 * ("ONE real-world product -> ONE products row -> MANY listings rows")
 * through the REAL `persistListing` boundary and the REAL
 * `resolveCanonicalProductIdentity`/`findCanonicalProductCandidates` logic
 * (only the Supabase transport is faked — see fake-supabase-catalog.ts).
 * Task sections 1, 2, 6, 7, 11.
 */

let catalog: ReturnType<typeof createFakeCatalog>;

vi.mock("@/lib/supabase-admin", () => ({
  get supabaseAdmin() {
    return catalog.supabaseAdmin;
  },
}));

/**
 * Simulates a WORKING DeepSeek identity check (never the real network call)
 * so this integration test can exercise the resolver's full, real
 * deterministic-then-AI flow — including cases where two differently-worded
 * titles for the same real product only agree once a shared, explicit
 * model-code token is recognised as meaningfully "the same." Realistic and
 * conservative: SAME_PRODUCT only when both sides share an actual
 * alphanumeric-with-digits token (a real model code), never a guess from
 * generic words alone. The hard-conflict tests below never reach this at
 * all — detectVariantConflict excludes those candidates before any AI call.
 */
vi.mock("@/catalog/product-identity/ai-identity-match", async () => {
  const actual = await vi.importActual<typeof import("@/catalog/product-identity/ai-identity-match")>(
    "@/catalog/product-identity/ai-identity-match"
  );

  return {
    ...actual,
    resolveAmbiguousCanonicalIdentityWithAI: async (
      a: { modelTokens: string[] },
      b: { modelTokens: string[] }
    ) => {
      const looksLikeModelCode = (token: string) => /\d/.test(token) && token.length >= 4;
      const shared = a.modelTokens.some((token) => looksLikeModelCode(token) && b.modelTokens.includes(token));

      return shared ? "SAME_PRODUCT" : "DIFFERENT_PRODUCT";
    },
  };
});

import { persistListing } from "./repository";
import type { ValidatedListing } from "./types";

const MARKETPLACE_SHOPEE = "marketplace-shopee";
const MARKETPLACE_SENHENG = "marketplace-senheng";
const MARKETPLACE_GENERIC = "marketplace-generic-retailer";
const MERCHANT_ID = "merchant-1";

function listing(overrides: Partial<ValidatedListing>): ValidatedListing {
  return {
    marketplaceSlug: "n/a",
    externalProductId: "ext-default",
    externalVariantId: "default",
    title: "Untitled",
    externalMerchantId: "merchant-ext",
    merchantName: "Some Seller",
    currentPrice: 100,
    currency: "MYR",
    productUrl: "https://example.com/p",
    ...overrides,
  };
}

beforeEach(() => {
  catalog = createFakeCatalog();
});

describe("Universal Canonical Product Identity — end-to-end through persistListing", () => {
  it("A: two Shopee listings (different external_product_ids, same washer model, differently-worded titles) -> 1 product, 2 listings, same product_id", async () => {
    const resultA = await persistListing(
      listing({
        externalProductId: "seller-a-item-123",
        brand: "Haier",
        title: "Haier 20KG Top Load Washer HWM200-316S6",
        currentPrice: 2199,
      }),
      { marketplaceId: MARKETPLACE_SHOPEE, merchantId: MERCHANT_ID, categoryId: null }
    );

    const resultB = await persistListing(
      listing({
        externalProductId: "seller-b-item-987",
        brand: "Haier",
        title: "HAIER Top Load Washing Machine 20kg HWM200-316S6",
        currentPrice: 2249,
      }),
      { marketplaceId: MARKETPLACE_SHOPEE, merchantId: MERCHANT_ID, categoryId: null }
    );

    expect(catalog.products).toHaveLength(1);
    expect(catalog.listings).toHaveLength(2);

    const productIdA = catalog.listings.find((row) => row.id === resultA.listingId)?.product_id;
    const productIdB = catalog.listings.find((row) => row.id === resultB.listingId)?.product_id;

    expect(productIdA).toBe(productIdB);
    expect(resultA.listingId).not.toBe(resultB.listingId);
  });

  it("A continued: a THIRD listing from a different marketplace (SenHeng), same exact model, different external id -> still 1 product, now 3 listings", async () => {
    await persistListing(
      listing({ externalProductId: "seller-a-item-123", brand: "Haier", title: "Haier 20KG Top Load Washer HWM200-316S6" }),
      { marketplaceId: MARKETPLACE_SHOPEE, merchantId: MERCHANT_ID, categoryId: null }
    );
    await persistListing(
      listing({ externalProductId: "seller-b-item-987", brand: "Haier", title: "HAIER Top Load Washing Machine 20kg HWM200-316S6" }),
      { marketplaceId: MARKETPLACE_SHOPEE, merchantId: MERCHANT_ID, categoryId: null }
    );
    await persistListing(
      listing({ externalProductId: "senheng-sku-001", brand: "Haier", title: "Haier 20kg Top Load Washer HWM200-316S6" }),
      { marketplaceId: MARKETPLACE_SENHENG, merchantId: MERCHANT_ID, categoryId: null }
    );

    expect(catalog.products).toHaveLength(1);
    expect(catalog.listings).toHaveLength(3);

    const productIds = new Set(catalog.listings.map((row) => row.product_id));

    expect(productIds.size).toBe(1);
  });

  it("F: a fourth listing (generic retailer) with the SAME model but an 18KG variant -> a SEPARATE product (2 products total), never merged", async () => {
    await persistListing(
      listing({ externalProductId: "seller-a-item-123", brand: "Haier", title: "Haier 20KG Top Load Washer HWM200-316S6" }),
      { marketplaceId: MARKETPLACE_SHOPEE, merchantId: MERCHANT_ID, categoryId: null }
    );

    await persistListing(
      listing({ externalProductId: "generic-item-1", brand: "Haier", title: "Haier 18KG Top Load Washer HWM200-316S6" }),
      { marketplaceId: MARKETPLACE_GENERIC, merchantId: MERCHANT_ID, categoryId: null }
    );

    expect(catalog.products).toHaveLength(2);
  });

  it("2: recapturing the SAME listing (same marketplace + external_product_id) with a new price updates the existing listing — no new product, no new listing row", async () => {
    const first = await persistListing(
      listing({ externalProductId: "seller-a-item-123", brand: "Haier", title: "Haier 20KG Top Load Washer HWM200-316S6", currentPrice: 2199 }),
      { marketplaceId: MARKETPLACE_SHOPEE, merchantId: MERCHANT_ID, categoryId: null }
    );

    const recapture = await persistListing(
      listing({ externalProductId: "seller-a-item-123", brand: "Haier", title: "Haier 20KG Top Load Washer HWM200-316S6", currentPrice: 2099 }),
      { marketplaceId: MARKETPLACE_SHOPEE, merchantId: MERCHANT_ID, categoryId: null }
    );

    expect(catalog.products).toHaveLength(1);
    expect(catalog.listings).toHaveLength(1);
    expect(recapture.listingId).toBe(first.listingId);
    expect(recapture.created).toBe(false);
    expect(recapture.priceChanged).toBe(true);
    expect(catalog.listings[0].current_price).toBe(2099);
  });

  it("6: a hard variant conflict (55-inch vs 65-inch) is NEVER attached to the same product_id, verified through the repository boundary", async () => {
    await persistListing(listing({ externalProductId: "tv-55-a", brand: "Samsung", title: 'Samsung 55" QLED TV Model-X' }), {
      marketplaceId: MARKETPLACE_SHOPEE,
      merchantId: MERCHANT_ID,
      categoryId: null,
    });

    await persistListing(listing({ externalProductId: "tv-65-a", brand: "Samsung", title: 'Samsung 65" QLED TV Model-X' }), {
      marketplaceId: MARKETPLACE_SENHENG,
      merchantId: MERCHANT_ID,
      categoryId: null,
    });

    expect(catalog.products).toHaveLength(2);
  });

  it("6: 128GB vs 256GB never attaches to the same product_id, through the repository boundary", async () => {
    await persistListing(listing({ externalProductId: "phone-128", brand: "Apple", title: "Apple iPhone 17 128GB Black" }), {
      marketplaceId: MARKETPLACE_SHOPEE,
      merchantId: MERCHANT_ID,
      categoryId: null,
    });

    await persistListing(listing({ externalProductId: "phone-256", brand: "Apple", title: "Apple iPhone 17 256GB Black" }), {
      marketplaceId: MARKETPLACE_SENHENG,
      merchantId: MERCHANT_ID,
      categoryId: null,
    });

    expect(catalog.products).toHaveLength(2);
  });

  it("6: 1-pack vs 2-pack never attaches to the same product_id, through the repository boundary", async () => {
    await persistListing(listing({ externalProductId: "cable-1", brand: "Anker", title: "Anker Cable 1-pack" }), {
      marketplaceId: MARKETPLACE_SHOPEE,
      merchantId: MERCHANT_ID,
      categoryId: null,
    });

    await persistListing(listing({ externalProductId: "cable-2", brand: "Anker", title: "Anker Cable 2-pack" }), {
      marketplaceId: MARKETPLACE_GENERIC,
      merchantId: MERCHANT_ID,
      categoryId: null,
    });

    expect(catalog.products).toHaveLength(2);
  });

  it("6: 1.0HP vs 1.5HP never attaches to the same product_id, through the repository boundary", async () => {
    await persistListing(listing({ externalProductId: "ac-10", brand: "Daikin", title: "Daikin Aircond 1.0HP Inverter" }), {
      marketplaceId: MARKETPLACE_SHOPEE,
      merchantId: MERCHANT_ID,
      categoryId: null,
    });

    await persistListing(listing({ externalProductId: "ac-15", brand: "Daikin", title: "Daikin Aircond 1.5HP Inverter" }), {
      marketplaceId: MARKETPLACE_SENHENG,
      merchantId: MERCHANT_ID,
      categoryId: null,
    });

    expect(catalog.products).toHaveLength(2);
  });

  it("7: canonical product.name/brand/image are set once by the FIRST listing and are never overwritten when a second retailer's listing attaches", async () => {
    await persistListing(
      listing({
        externalProductId: "seller-a-item-123",
        brand: "Haier",
        title: "Haier 20KG Top Load Washer HWM200-316S6",
        imageUrl: "https://shopee.example/original-image.jpg",
      }),
      { marketplaceId: MARKETPLACE_SHOPEE, merchantId: MERCHANT_ID, categoryId: null }
    );

    const originalName = catalog.products[0].name;
    const originalBrand = catalog.products[0].brand;
    const originalImage = catalog.products[0].image_url;

    await persistListing(
      listing({
        externalProductId: "senheng-sku-001",
        brand: "Haier",
        title: "haier washer 20kg lower quality title HWM200-316S6",
        imageUrl: "https://senheng.example/different-image.jpg",
      }),
      { marketplaceId: MARKETPLACE_SENHENG, merchantId: MERCHANT_ID, categoryId: null }
    );

    expect(catalog.products).toHaveLength(1);
    expect(catalog.products[0].name).toBe(originalName);
    expect(catalog.products[0].brand).toBe(originalBrand);
    expect(catalog.products[0].image_url).toBe(originalImage);
  });

  it("11/16: THREE sources (Shopee, Lazada-shaped generic, SenHeng), same exact model -> 1 product, 3 listings, independent prices and destination URLs", async () => {
    const shopee = await persistListing(
      listing({ externalProductId: "shopee-1", brand: "Razer", title: "Razer Barracuda X", currentPrice: 199, productUrl: "https://shopee.com.my/a" }),
      { marketplaceId: MARKETPLACE_SHOPEE, merchantId: MERCHANT_ID, categoryId: null }
    );
    const lazada = await persistListing(
      listing({ externalProductId: "lazada-1", brand: "Razer", title: "Razer Barracuda X", currentPrice: 209, productUrl: "https://lazada.com.my/b" }),
      { marketplaceId: MARKETPLACE_GENERIC, merchantId: MERCHANT_ID, categoryId: null }
    );
    const senheng = await persistListing(
      listing({ externalProductId: "senheng-1", brand: "Razer", title: "Razer Barracuda X", currentPrice: 219, productUrl: "https://senheng.com.my/c" }),
      { marketplaceId: MARKETPLACE_SENHENG, merchantId: MERCHANT_ID, categoryId: null }
    );

    expect(catalog.products).toHaveLength(1);
    expect(catalog.listings).toHaveLength(3);

    const productIds = new Set([shopee, lazada, senheng].map((result) => catalog.listings.find((row) => row.id === result.listingId)?.product_id));

    expect(productIds.size).toBe(1);

    const prices = catalog.listings.map((row) => row.current_price);
    const urls = catalog.listings.map((row) => row.product_url);

    expect(new Set(prices).size).toBe(3);
    expect(new Set(urls).size).toBe(3);
  });
});
