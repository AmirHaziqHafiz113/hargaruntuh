import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: { from: vi.fn() } }));

import { mapProduct, parseMarketBenchmark, type RawProductRow } from "./public-product";

/**
 * The Razer Barracuda X example used throughout the Shopee market-benchmark
 * work: RM274.88 Shopee price vs RM519 median / RM363 lowest Malaysia
 * retail, RM244.12 real savings, ~47% real discount, MEDIUM confidence.
 */
function razerMarketBenchmarkReason(overrides: Record<string, unknown> = {}) {
  return {
    algorithmVersion: 1,
    previousPrice: 519,
    currentPrice: 274.88,
    savingsAmount: 244.12,
    discountPercent: 47,
    components: { priceDrop: 0, savings: 0, rating: 0, reviews: 0 },
    evidenceType: "RETAILER_REFERENCE",
    marketEvidenceType: "MALAYSIA_RETAIL_BENCHMARK",
    eventType: "NEW_DEAL",
    source: "shopee-manual-affiliate",
    evidenceSource: "product_page",
    marketBenchmark: {
      officialRrp: null,
      officialRrpUrl: null,
      medianRetailPrice: 519,
      lowestRetailPrice: 363,
      retailerCount: 2,
      confidence: "MEDIUM",
      observations: [
        { merchantName: "Razer Official Store", price: 519, url: "https://razer.com/my/product", observedAt: "2026-09-01T00:00:00.000Z", identityConfidence: "HIGH" },
        { merchantName: "Lazada MY", price: 363, url: "https://lazada.com.my/product", observedAt: "2026-09-02T00:00:00.000Z", identityConfidence: "MEDIUM" },
      ],
    },
    aiJudge: { verdict: "STRONG_DEAL", score: 85, reason: "Strong real discount vs Malaysia retail.", judgedAt: "2026-09-03T00:00:00.000Z" },
    ...overrides,
  };
}

describe("parseMarketBenchmark", () => {
  it("A: returns null when reason has no marketBenchmark field at all (e.g. a non-Shopee deal)", () => {
    const reason = { algorithmVersion: 1, components: { priceDrop: 1, savings: 1, rating: 0, reviews: 0 } };

    expect(parseMarketBenchmark(reason, 274.88, null)).toBeNull();
  });

  it("B: returns null for a null/non-object reason", () => {
    expect(parseMarketBenchmark(null, 274.88, null)).toBeNull();
    expect(parseMarketBenchmark(undefined, 274.88, null)).toBeNull();
    expect(parseMarketBenchmark("not an object", 274.88, null)).toBeNull();
  });

  it("C: returns null when marketBenchmark carries zero usable evidence (no observations, no officialRrp, no medianRetailPrice)", () => {
    const reason = razerMarketBenchmarkReason({
      marketBenchmark: { officialRrp: null, officialRrpUrl: null, medianRetailPrice: null, lowestRetailPrice: null, retailerCount: 0, confidence: "INSUFFICIENT_EVIDENCE", observations: [] },
    });

    expect(parseMarketBenchmark(reason, 274.88, null)).toBeNull();
  });

  it("D: computes realSavings/realDiscountPercent against medianRetailPrice — matching the Razer Barracuda X worked example (RM244.12, ~47%)", () => {
    const benchmark = parseMarketBenchmark(razerMarketBenchmarkReason(), 274.88, null);

    expect(benchmark).not.toBeNull();
    expect(benchmark!.medianRetailPrice).toBe(519);
    expect(benchmark!.lowestRetailPrice).toBe(363);
    expect(benchmark!.realSavings).toBeCloseTo(244.12, 2);
    expect(Math.round(benchmark!.realDiscountPercent!)).toBe(47);
    expect(benchmark!.confidence).toBe("MEDIUM");
  });

  it("E: Official Malaysia RRP is null when not present in the stored evidence — never fabricated", () => {
    const benchmark = parseMarketBenchmark(razerMarketBenchmarkReason(), 274.88, null);

    expect(benchmark!.officialRrp).toBeNull();
  });

  it("E2: Official Malaysia RRP is surfaced, with its comparison figures, when it IS present", () => {
    const reason = razerMarketBenchmarkReason({
      marketBenchmark: {
        officialRrp: 599,
        officialRrpUrl: "https://razer.com/my/rrp",
        medianRetailPrice: 519,
        lowestRetailPrice: 363,
        retailerCount: 2,
        confidence: "HIGH",
        observations: [{ merchantName: "Razer Official Store", price: 519, url: "https://razer.com/my/product", observedAt: null, identityConfidence: "HIGH" }],
      },
    });

    const benchmark = parseMarketBenchmark(reason, 274.88, null);

    expect(benchmark!.officialRrp).toBe(599);
    expect(benchmark!.vsRrpSavings).toBeCloseTo(599 - 274.88, 2);
  });

  it("F: drops a malformed observation (missing/blank URL) but keeps the valid ones", () => {
    const reason = razerMarketBenchmarkReason({
      marketBenchmark: {
        officialRrp: null,
        officialRrpUrl: null,
        medianRetailPrice: 519,
        lowestRetailPrice: 363,
        retailerCount: 2,
        confidence: "MEDIUM",
        observations: [
          { merchantName: "Razer Official Store", price: 519, url: "https://razer.com/my/product", observedAt: "2026-09-01T00:00:00.000Z", identityConfidence: "HIGH" },
          { merchantName: "No Source Retailer", price: 400, url: "", identityConfidence: "LOW" },
          { merchantName: "Missing price field", url: "https://example.com" },
        ],
      },
    });

    const benchmark = parseMarketBenchmark(reason, 274.88, null);

    expect(benchmark!.observations).toHaveLength(1);
    expect(benchmark!.observations[0].merchantName).toBe("Razer Official Store");
  });

  it("G: retailerCount falls back to the parsed observation count when the raw field is missing/non-numeric", () => {
    const reason = razerMarketBenchmarkReason({
      marketBenchmark: {
        officialRrp: null,
        officialRrpUrl: null,
        medianRetailPrice: 519,
        lowestRetailPrice: 519,
        retailerCount: "not-a-number",
        confidence: "LOW",
        observations: [{ merchantName: "Solo Retailer", price: 519, url: "https://example.com", observedAt: null, identityConfidence: "HIGH" }],
      },
    });

    expect(parseMarketBenchmark(reason, 274.88, null)!.retailerCount).toBe(1);
  });

  it("H: never conflates Shopee's own seller-listed originalPrice with medianRetailPrice — vsLowestRetail/vsRrp use shopeePrice, never originalPrice", () => {
    // sellerOriginalPrice only affects sellerClaimedDiscountPercent (not
    // read into PublicMarketBenchmark at all) — realSavings/vsLowestRetail
    // must be identical whether or not an original price is passed.
    const withOriginal = parseMarketBenchmark(razerMarketBenchmarkReason(), 274.88, 519);
    const withoutOriginal = parseMarketBenchmark(razerMarketBenchmarkReason(), 274.88, null);

    expect(withOriginal!.realSavings).toBe(withoutOriginal!.realSavings);
    expect(withOriginal!.vsLowestRetailSavings).toBe(withoutOriginal!.vsLowestRetailSavings);
  });
});

describe("mapProduct — end-to-end market benchmark wiring", () => {
  function buildRow(dealReason: unknown): RawProductRow {
    return {
      id: "prod-1",
      slug: "razer-barracuda-x",
      name: "Razer Barracuda X",
      brand: "Razer",
      description: null,
      image_url: null,
      created_at: "2026-01-01T00:00:00.000Z",
      category: null,
      listings: [
        {
          id: "listing-1",
          external_variant_id: "default",
          title: "Razer Barracuda X",
          current_price: 274.88,
          original_price: null,
          currency: "MYR",
          image_url: null,
          rating: null,
          review_count: null,
          stock_status: "in_stock",
          marketplace: { name: "Shopee", slug: "shopee" },
          merchant: null,
          deals: [
            {
              id: "deal-1",
              score: 85,
              current_price: 274.88,
              reference_price: 519,
              savings_amount: 244.12,
              discount_percent: 47,
              detected_at: "2026-09-03T00:00:00.000Z",
              reason: dealReason,
            },
          ],
        },
      ],
    };
  }

  it("I: a Shopee-manual deal's stored reason produces a populated marketBenchmark on the mapped product", () => {
    const product = mapProduct(buildRow(razerMarketBenchmarkReason()));

    const activeDeal = product.listings[0].activeDeal;

    expect(activeDeal).not.toBeNull();
    expect(activeDeal!.marketBenchmark).not.toBeNull();
    expect(activeDeal!.marketBenchmark!.medianRetailPrice).toBe(519);
    expect(activeDeal!.marketBenchmark!.observations).toHaveLength(2);
  });

  it("J: a deal whose reason has no marketBenchmark (e.g. an automated/website deal) maps to marketBenchmark: null — the existing behavior", () => {
    const product = mapProduct(
      buildRow({ algorithmVersion: 1, components: { priceDrop: 10, savings: 5, rating: 0, reviews: 0 } })
    );

    expect(product.listings[0].activeDeal!.marketBenchmark).toBeNull();
  });
});
