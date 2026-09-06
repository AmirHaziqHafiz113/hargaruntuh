import { describe, expect, it } from "vitest";

import { computeMarketBenchmark } from "./benchmark";
import type { MarketPriceObservation } from "./types";

let counter = 0;

function observation(overrides: Partial<MarketPriceObservation> = {}): MarketPriceObservation {
  counter += 1;

  return {
    merchant: `Retailer ${counter}`,
    url: `https://example.my/product-${counter}`,
    price: 299,
    referencePrice: null,
    availability: "in_stock",
    sourceType: "MARKETPLACE_CURRENT_PRICE",
    capturedAt: "2026-01-01T00:00:00.000Z",
    identityConfidence: "HIGH",
    ...overrides,
  };
}

describe("computeMarketBenchmark", () => {
  // D. Simple median of three clustered prices.
  it("D: prices 299, 319, 289 -> median 299", () => {
    const result = computeMarketBenchmark([observation({ price: 299 }), observation({ price: 319 }), observation({ price: 289 })]);

    expect(result.medianMarketPrice).toBe(299);
  });

  // E. An obvious high outlier must not distort the typical market price.
  it("E: an obvious high outlier does not distort the median or lowest credible price", () => {
    const result = computeMarketBenchmark([
      observation({ price: 299 }),
      observation({ price: 319 }),
      observation({ price: 289 }),
      observation({ price: 699 }), // suspicious outlier
    ]);

    expect(result.medianMarketPrice).toBe(299);
    expect(result.lowestCrediblePrice).toBe(289);
    expect(result.observationCount).toBe(3);
  });

  // F. Official RRP + 2 retailers -> HIGH confidence.
  it("F: official RRP + 2 retailers -> HIGH confidence", () => {
    const result = computeMarketBenchmark([
      observation({ price: 399, sourceType: "OFFICIAL_MY_RRP" }),
      observation({ price: 299 }),
      observation({ price: 319 }),
    ]);

    expect(result).toMatchObject({ status: "ok", confidence: "HIGH", officialRrp: 399, observationCount: 2 });
  });

  // G. 3 retailers alone -> HIGH confidence.
  it("G: 3 independent retailers (no official RRP) -> HIGH confidence", () => {
    const result = computeMarketBenchmark([observation({ price: 299 }), observation({ price: 319 }), observation({ price: 289 })]);

    expect(result).toMatchObject({ status: "ok", confidence: "HIGH", observationCount: 3 });
  });

  // H. 2 retailers -> MEDIUM.
  it("H: 2 credible retailers -> MEDIUM confidence", () => {
    const result = computeMarketBenchmark([observation({ price: 299 }), observation({ price: 319 })]);

    expect(result).toMatchObject({ status: "ok", confidence: "MEDIUM", observationCount: 2 });
  });

  // I. 1 retailer -> LOW.
  it("I: a single observation is LOW confidence — insufficient for a broad market claim", () => {
    const result = computeMarketBenchmark([observation({ price: 299 })]);

    expect(result).toMatchObject({ status: "ok", confidence: "LOW", observationCount: 1 });
  });

  it("zero observations -> INSUFFICIENT_EVIDENCE, never a fabricated figure", () => {
    const result = computeMarketBenchmark([]);

    expect(result).toEqual({
      status: "INSUFFICIENT_EVIDENCE",
      officialRrp: null,
      medianMarketPrice: null,
      lowestCrediblePrice: null,
      observationCount: 0,
      confidence: "INSUFFICIENT_EVIDENCE",
      observations: [],
    });
  });

  // J. A wrong-variant (LOW identity confidence) observation is excluded.
  it("J: a LOW-identity-confidence observation (wrong product variant) is excluded from the benchmark", () => {
    const result = computeMarketBenchmark([
      observation({ price: 299 }),
      observation({ price: 319 }),
      observation({ price: 50, identityConfidence: "LOW" }), // wrong variant — must never pull the benchmark down
    ]);

    expect(result.observationCount).toBe(2);
    expect(result.medianMarketPrice).not.toBe(50);
  });

  it("excludes out-of-stock observations from the benchmark", () => {
    const result = computeMarketBenchmark([observation({ price: 299 }), observation({ price: 319 }), observation({ price: 10, availability: "out_of_stock" })]);

    expect(result.observationCount).toBe(2);
  });

  it("never lets outlier exclusion collapse the evidence to nothing", () => {
    const result = computeMarketBenchmark([observation({ price: 100 }), observation({ price: 100 })]);

    expect(result.observationCount).toBe(2);
    expect(result.medianMarketPrice).toBe(100);
  });
});
