import { describe, expect, it, vi } from "vitest";

// market-qualify.ts statically imports existing-data-provider.ts, which
// imports the real supabaseAdmin singleton — every test here injects its
// own `fetchMarketObservations` override so the real provider is never
// actually CALLED, but the module still needs to LOAD without throwing on
// a missing NEXT_PUBLIC_SUPABASE_URL env var.
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import { qualifyShopeeDealAgainstMarket } from "./market-qualify";
import type { MarketPriceProviderResult } from "./market/types";

function observation(price: number, sourceType: MarketPriceProviderResult["observations"][number]["sourceType"] = "MARKETPLACE") {
  return {
    merchantName: "Retailer",
    productTitle: null,
    url: "https://example.my/product",
    price,
    availability: "in_stock" as const,
    sourceType,
    observedAt: "2026-01-01T00:00:00.000Z",
    identityConfidence: "HIGH" as const,
  };
}

describe("qualifyShopeeDealAgainstMarket", () => {
  // A. No Shopee reference price at all, but a valid retail benchmark exists.
  it("A: no sellerOriginalPrice, retail prices 239/259/269 -> median 259, MALAYSIA_RETAIL_BENCHMARK, referencePrice 259", async () => {
    const fetchMarketObservations = vi.fn(async (): Promise<MarketPriceProviderResult> => ({
      observations: [observation(239), observation(259), observation(269)],
    }));

    const result = await qualifyShopeeDealAgainstMarket(
      { productTitle: "Razer BlackShark V2 X", shopeePrice: 88.91, sellerOriginalPrice: null },
      { fetchMarketObservations }
    );

    expect(result.marketEvidence.medianRetailPrice).toBe(259);
    expect(result.evidenceType).toBe("MALAYSIA_RETAIL_BENCHMARK");
    expect(result.referencePrice).toBe(259);
  });

  // B. Same as A — confirms qualification never falls through to "no reference" just because Shopee showed none.
  it("B: MUST NOT report no-reference-available when a valid retail benchmark exists, even with sellerOriginalPrice null", async () => {
    const fetchMarketObservations = vi.fn(async (): Promise<MarketPriceProviderResult> => ({
      observations: [observation(239), observation(259), observation(269)],
    }));

    const result = await qualifyShopeeDealAgainstMarket(
      { productTitle: "Razer BlackShark V2 X", shopeePrice: 88.91, sellerOriginalPrice: null },
      { fetchMarketObservations }
    );

    expect(result.referencePrice).not.toBeNull();
    expect(result.evidenceType).not.toBeNull();
  });

  // C. Seller says RM649 original; market median RM259 — the seller claim never drives the qualification reference price.
  it("C: a seller-claimed RM649 original price does not drive qualification when a retail median exists", async () => {
    const fetchMarketObservations = vi.fn(async (): Promise<MarketPriceProviderResult> => ({
      observations: [observation(259), observation(259), observation(259)],
    }));

    const result = await qualifyShopeeDealAgainstMarket(
      { productTitle: "Razer BlackShark V2 X", shopeePrice: 92.91, sellerOriginalPrice: 649 },
      { fetchMarketObservations }
    );

    expect(result.referencePrice).toBe(259);
    expect(result.referencePrice).not.toBe(649);
    expect(result.evidenceType).toBe("MALAYSIA_RETAIL_BENCHMARK");
  });

  // K. Seller 999->299 (large claimed %), market median ~309 -> a SMALL real saving.
  it("K: passes a small real saving when the seller's huge claimed discount barely beats the typical retail price", async () => {
    const fetchMarketObservations = vi.fn(async (): Promise<MarketPriceProviderResult> => ({
      observations: [observation(309), observation(309), observation(309)],
    }));

    const result = await qualifyShopeeDealAgainstMarket(
      { productTitle: "Razer Viper Mini", shopeePrice: 299, sellerOriginalPrice: 999 },
      { fetchMarketObservations }
    );

    expect(result.marketEvidence.medianRetailPrice).toBe(309);
    expect(result.comparison.realDiscountPercent).toBeLessThan(10);
  });

  // L. Seller 649->92.91, market median 299 -> a LARGE real saving.
  it("L: passes a large real saving for a genuinely strong Shopee price", async () => {
    const fetchMarketObservations = vi.fn(async (): Promise<MarketPriceProviderResult> => ({
      observations: [observation(299), observation(299), observation(299)],
    }));

    const result = await qualifyShopeeDealAgainstMarket(
      { productTitle: "Razer BlackShark V2 X", shopeePrice: 92.91, sellerOriginalPrice: 649 },
      { fetchMarketObservations }
    );

    expect(result.marketEvidence.medianRetailPrice).toBe(299);
    expect(result.comparison.realDiscountPercent).toBeGreaterThan(60);
  });

  // I. A wrong model variant is excluded — never queries when identity confidence is LOW.
  it("I: never queries the market provider (MARKET_MATCH_UNCERTAIN) when product identity confidence is LOW", async () => {
    const fetchMarketObservations = vi.fn(async (): Promise<MarketPriceProviderResult> => ({ observations: [observation(299)] }));

    const result = await qualifyShopeeDealAgainstMarket(
      { productTitle: "Generic USB Cable 1m", shopeePrice: 10, sellerOriginalPrice: 20 },
      { fetchMarketObservations }
    );

    expect(fetchMarketObservations).not.toHaveBeenCalled();
    expect(result.marketEvidence.confidence).toBe("MARKET_MATCH_UNCERTAIN");
  });

  it("falls back to the legacy RETAILER_REFERENCE evidence type (Shopee's own price) when no retail benchmark could be computed at all", async () => {
    const fetchMarketObservations = vi.fn(async (): Promise<MarketPriceProviderResult> => ({ observations: [] }));

    const result = await qualifyShopeeDealAgainstMarket(
      { productTitle: "Razer BlackShark V2 X", shopeePrice: 92.91, sellerOriginalPrice: 649 },
      { fetchMarketObservations }
    );

    expect(result.evidenceType).toBe("RETAILER_REFERENCE");
    expect(result.referencePrice).toBe(649);
  });

  it("reports no usable evidence at all (evidenceType null) when neither a retail benchmark nor a Shopee reference price exists", async () => {
    const fetchMarketObservations = vi.fn(async (): Promise<MarketPriceProviderResult> => ({ observations: [] }));

    const result = await qualifyShopeeDealAgainstMarket(
      { productTitle: "Razer BlackShark V2 X", shopeePrice: 92.91, sellerOriginalPrice: null },
      { fetchMarketObservations }
    );

    expect(result.evidenceType).toBeNull();
    expect(result.referencePrice).toBeNull();
  });
});
