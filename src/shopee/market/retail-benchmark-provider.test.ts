import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import { computeMarketBenchmark } from "./benchmark";
import { createMalaysiaRetailBenchmarkProvider } from "./retail-benchmark-provider";
import type { RetailMatchDecision } from "./retail-matching";
import type { RetailCandidate } from "./retail-types";
import type { IdentityConfidence, MarketPriceObservation, MarketPriceProviderResult, MarketPriceQuery } from "./types";

const REAIM_QUERY: MarketPriceQuery = { brand: "reaim", model: "air compressor engin 30l 1500w", shopeeTitle: "REAIM Air Compressor Engin 30L 1500W" };

function candidate(merchant: string, url: string, price: number, title = "REAIM Air Compressor Engin 30L 1500W"): RetailCandidate {
  return { merchant, title, url, currentPrice: price, currency: "MYR", availability: "in_stock", capturedAt: "2026-01-01T00:00:00.000Z" };
}

function acceptAllMatcher(identityConfidence: IdentityConfidence = "HIGH") {
  return async (): Promise<RetailMatchDecision> => ({ accepted: true, identityConfidence, reason: "test" });
}

describe("createMalaysiaRetailBenchmarkProvider", () => {
  // Test A: 3 retailer observations (399/429/389) -> median 399 via the shared benchmark calculation.
  it("A: merges acquired candidates from 3 retailers into observations whose median is 399", async () => {
    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async (): Promise<MarketPriceProviderResult> => ({ observations: [] }),
      acquisitionProvider: {
        providerName: "fake",
        acquireCandidates: async (): Promise<{ candidates: RetailCandidate[] }> => ({
          candidates: [candidate("Retailer A", "https://a.my/p", 399), candidate("Retailer B", "https://b.my/p", 429), candidate("Retailer C", "https://c.my/p", 389)],
        }),
      },
      matchCandidate: acceptAllMatcher(),
    });

    const result = await provider.fetchObservations(REAIM_QUERY);
    const benchmark = computeMarketBenchmark(result.observations);

    expect(benchmark.medianRetailPrice).toBe(399);
    expect(benchmark.lowestRetailPrice).toBe(389);
    expect(benchmark.retailerCount).toBe(3);
  });

  // Test C: exactly one retailer found -> LOW confidence ("Limited retail evidence" in the admin UI), source URL retained.
  it("C: a single retailer observation yields LOW confidence with the source URL retained", async () => {
    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async (): Promise<MarketPriceProviderResult> => ({ observations: [] }),
      acquisitionProvider: {
        providerName: "fake",
        acquireCandidates: async () => ({ candidates: [candidate("Only Retailer", "https://only.my/p", 399)] }),
      },
      matchCandidate: acceptAllMatcher(),
    });

    const result = await provider.fetchObservations(REAIM_QUERY);
    const benchmark = computeMarketBenchmark(result.observations);

    expect(benchmark.confidence).toBe("LOW");
    expect(benchmark.retailerCount).toBe(1);
    expect(benchmark.observations[0].url).toBe("https://only.my/p");
  });

  // Test D: an accepted-looking candidate with no URL must be rejected, never reaching the benchmark.
  it("D: rejects a candidate observation with a blank URL", async () => {
    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async (): Promise<MarketPriceProviderResult> => ({ observations: [] }),
      acquisitionProvider: {
        providerName: "fake",
        acquireCandidates: async () => ({
          candidates: [candidate("No URL Retailer", "", 399), candidate("Good Retailer", "https://good.my/p", 399)],
        }),
      },
      matchCandidate: acceptAllMatcher(),
    });

    const result = await provider.fetchObservations(REAIM_QUERY);

    expect(result.observations).toHaveLength(1);
    expect(result.observations[0].merchantName).toBe("Good Retailer");
  });

  // Test F: the exact same model observed from 3 retailers -> HIGH confidence.
  it("F: three independent retailers of the exact same model produce HIGH confidence", async () => {
    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async (): Promise<MarketPriceProviderResult> => ({ observations: [] }),
      acquisitionProvider: {
        providerName: "fake",
        acquireCandidates: async () => ({
          candidates: [candidate("A", "https://a.my/p", 399), candidate("B", "https://b.my/p", 405), candidate("C", "https://c.my/p", 395)],
        }),
      },
      matchCandidate: acceptAllMatcher("HIGH"),
    });

    const result = await provider.fetchObservations(REAIM_QUERY);
    const benchmark = computeMarketBenchmark(result.observations);

    expect(benchmark.confidence).toBe("HIGH");
  });

  // Test G: cached evidence is already sufficient (>=3 credible) -> acquisition must never run.
  it("G: skips live acquisition entirely when cached observations already have >=3 credible entries", async () => {
    const cachedObservations: MarketPriceObservation[] = [
      { merchantName: "A", productTitle: null, price: 399, url: "https://a.my/p", availability: "in_stock", sourceType: "ESTABLISHED_RETAILER", observedAt: "2026-01-01T00:00:00.000Z", identityConfidence: "HIGH" },
      { merchantName: "B", productTitle: null, price: 409, url: "https://b.my/p", availability: "in_stock", sourceType: "ESTABLISHED_RETAILER", observedAt: "2026-01-01T00:00:00.000Z", identityConfidence: "HIGH" },
      { merchantName: "C", productTitle: null, price: 389, url: "https://c.my/p", availability: "in_stock", sourceType: "ESTABLISHED_RETAILER", observedAt: "2026-01-01T00:00:00.000Z", identityConfidence: "HIGH" },
    ];
    const acquireCandidates = vi.fn(async () => ({ candidates: [] }));

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async (): Promise<MarketPriceProviderResult> => ({ observations: cachedObservations }),
      acquisitionProvider: { providerName: "fake", acquireCandidates },
    });

    const result = await provider.fetchObservations(REAIM_QUERY);

    expect(acquireCandidates).not.toHaveBeenCalled();
    expect(result.observations).toEqual(cachedObservations);
  });

  it("runs live acquisition when cached evidence is insufficient (fewer than 3 credible observations)", async () => {
    const cachedObservations: MarketPriceObservation[] = [
      { merchantName: "A", productTitle: null, price: 399, url: "https://a.my/p", availability: "in_stock", sourceType: "ESTABLISHED_RETAILER", observedAt: "2026-01-01T00:00:00.000Z", identityConfidence: "HIGH" },
    ];
    const acquireCandidates = vi.fn(async () => ({ candidates: [candidate("New Retailer", "https://new.my/p", 410)] }));

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async (): Promise<MarketPriceProviderResult> => ({ observations: cachedObservations }),
      acquisitionProvider: { providerName: "fake", acquireCandidates },
      matchCandidate: acceptAllMatcher(),
    });

    const result = await provider.fetchObservations(REAIM_QUERY);

    expect(acquireCandidates).toHaveBeenCalled();
    expect(result.observations).toHaveLength(2);
  });

  it("threads shopeeTitle through to the matcher for AI disambiguation", async () => {
    let receivedShopeeTitle: string | null = null;

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async (): Promise<MarketPriceProviderResult> => ({ observations: [] }),
      acquisitionProvider: {
        providerName: "fake",
        acquireCandidates: async () => ({ candidates: [candidate("A", "https://a.my/p", 399)] }),
      },
      matchCandidate: async (shopeeTitle: string): Promise<RetailMatchDecision> => {
        receivedShopeeTitle = shopeeTitle;

        return { accepted: true, identityConfidence: "HIGH", reason: "test" };
      },
    });

    await provider.fetchObservations(REAIM_QUERY);

    expect(receivedShopeeTitle).toBe("REAIM Air Compressor Engin 30L 1500W");
  });

  it("never accepts a rejected match into the returned observations", async () => {
    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async (): Promise<MarketPriceProviderResult> => ({ observations: [] }),
      acquisitionProvider: {
        providerName: "fake",
        acquireCandidates: async () => ({ candidates: [candidate("Wrong Product Retailer", "https://wrong.my/p", 50)] }),
      },
      matchCandidate: async (): Promise<RetailMatchDecision> => ({ accepted: false, identityConfidence: "LOW", reason: "different product" }),
    });

    const result = await provider.fetchObservations(REAIM_QUERY);

    expect(result.observations).toHaveLength(0);
  });
});
