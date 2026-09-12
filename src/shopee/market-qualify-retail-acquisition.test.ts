/**
 * End-to-end tests wiring the new Malaysia Retail Acquisition Engine
 * (src/shopee/market/on-demand-retail-acquisition.ts,
 * retail-matching.ts, retail-benchmark-provider.ts) through
 * qualifyShopeeDealAgainstMarket and the shared deterministic
 * passesCheapDealFilter — task's Tests A, I, and the REAIM RM296.98
 * worked example from the production trigger this phase started from.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import { passesCheapDealFilter } from "@/watcher/deal-filter";

import { qualifyShopeeDealAgainstMarket } from "./market-qualify";
import { createMalaysiaRetailBenchmarkProvider } from "./market/retail-benchmark-provider";
import type { RetailCandidate } from "./market/retail-types";

const REAIM_TITLE = "REAIM Air Compressor Engin 30L 1500W Mini Silent Energy Saving Oil-free";

function candidate(merchant: string, url: string, price: number, title = REAIM_TITLE): RetailCandidate {
  return {
    merchant,
    title,
    url,
    currentPrice: price,
    currency: "MYR",
    availability: "in_stock",
    capturedAt: "2026-01-01T00:00:00.000Z",
    pageConfirmation: "confirmed_product",
  };
}

describe("Malaysia Retail Acquisition Engine — end to end via qualifyShopeeDealAgainstMarket", () => {
  // Test A + the production REAIM RM296.98 example: 3 retailers (399/429/389) -> median 399 -> real savings 102.02 -> filter passes.
  it("A: REAIM RM296.98 vs acquired retail prices 399/429/389 -> median 399, real savings 102.02, passes the deterministic filter", async () => {
    const fetchMarketObservations = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: {
        providerName: "fake",
        acquireCandidates: async () => ({
          candidates: [
            candidate("Retailer A", "https://a.my/reaim-compressor-30l", 399),
            candidate("Retailer B", "https://b.my/reaim-compressor-30l", 429),
            candidate("Retailer C", "https://c.my/reaim-compressor-30l", 389),
          ],
        }),
      },
      matchCandidate: async () => ({ accepted: true, identityConfidence: "HIGH", aiOutcome: "NOT_USED", reason: "test" }),
    }).fetchObservations;

    const qualification = await qualifyShopeeDealAgainstMarket(
      { productTitle: REAIM_TITLE, shopeePrice: 296.98, sellerOriginalPrice: null },
      { fetchMarketObservations }
    );

    expect(qualification.evidenceType).toBe("MALAYSIA_RETAIL_BENCHMARK");
    expect(qualification.referencePrice).toBe(399);

    const filterResult = passesCheapDealFilter({ currentPrice: 296.98, referencePrice: qualification.referencePrice });

    expect(filterResult.passes).toBe(true);
    expect(filterResult.savingsAmount).toBeCloseTo(102.02, 2);
    expect(filterResult.discountPercent).toBeCloseTo(25.57, 2);
  });

  // Test I: Shopee RM390 vs retail median RM399 -> a small real discount, deterministic filter behaves normally (not artificially inflated or blocked).
  it("I: Shopee RM390 vs retail median RM399 -> a small real discount computed normally", async () => {
    const fetchMarketObservations = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: {
        providerName: "fake",
        acquireCandidates: async () => ({
          candidates: [
            candidate("Retailer A", "https://a.my/reaim-compressor-30l", 399),
            candidate("Retailer B", "https://b.my/reaim-compressor-30l", 399),
            candidate("Retailer C", "https://c.my/reaim-compressor-30l", 399),
          ],
        }),
      },
      matchCandidate: async () => ({ accepted: true, identityConfidence: "HIGH", aiOutcome: "NOT_USED", reason: "test" }),
    }).fetchObservations;

    const qualification = await qualifyShopeeDealAgainstMarket(
      { productTitle: REAIM_TITLE, shopeePrice: 390, sellerOriginalPrice: null },
      { fetchMarketObservations }
    );

    expect(qualification.referencePrice).toBe(399);

    const filterResult = passesCheapDealFilter({ currentPrice: 390, referencePrice: qualification.referencePrice });

    expect(filterResult.discountPercent).toBeCloseTo(2.26, 1);
    expect(filterResult.passes).toBe(false);
  });

  // Test E, end-to-end: a wrong-capacity retailer listing (20L) must never be accepted into the benchmark for a 30L query.
  it("E (end to end): a 20L retailer listing is rejected by the real deterministic matcher, never entering the benchmark", async () => {
    const fetchMarketObservations = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: {
        providerName: "fake",
        acquireCandidates: async () => ({
          candidates: [candidate("Wrong Capacity Retailer", "https://wrong.my/reaim-compressor-20l", 250, "REAIM Air Compressor Engine 20L 1500W Portable")],
        }),
      },
      // matchCandidate intentionally omitted -> uses the REAL deterministic matcher (retail-matching.ts).
    }).fetchObservations;

    const qualification = await qualifyShopeeDealAgainstMarket(
      { productTitle: REAIM_TITLE, shopeePrice: 296.98, sellerOriginalPrice: null },
      { fetchMarketObservations }
    );

    expect(qualification.evidenceType).toBeNull();
    expect(qualification.marketEvidence.retailerCount).toBe(0);
  });
});
