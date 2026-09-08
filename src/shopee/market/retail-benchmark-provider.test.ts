import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import { extractShopeeProductIdentity } from "../product-identity";
import { computeMarketBenchmark } from "./benchmark";
import { computeSourceIdentityFingerprint } from "./identity-fingerprint";
import { createMalaysiaRetailBenchmarkProvider } from "./retail-benchmark-provider";
import { matchRetailCandidate, type RetailMatchDecision } from "./retail-matching";
import type { FetchRetailProductParams, FetchRetailProductResult } from "./retail-fetch";
import type { RetailCandidate } from "./retail-types";
import type { DiscoveredUrlCandidate, RetailUrlDiscoveryProvider } from "./retail-url-discovery-types";
import type { TavilySearchResult, TavilyWebResult } from "./tavily/client";
import { createTavilyRetailUrlDiscoveryProvider } from "./tavily/tavily-retail-url-discovery";
import type { IdentityConfidence, MarketPriceObservation, MarketPriceProviderResult, MarketPriceQuery } from "./types";

const REAIM_QUERY: MarketPriceQuery = { brand: "reaim", model: "air compressor engin 30l 1500w", shopeeTitle: "REAIM Air Compressor Engin 30L 1500W" };

function candidate(merchant: string, url: string, price: number, title = "REAIM Air Compressor Engin 30L 1500W"): RetailCandidate {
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

function acceptAllMatcher(identityConfidence: IdentityConfidence = "HIGH") {
  return async (): Promise<RetailMatchDecision> => ({
    accepted: true,
    identityConfidence,
    aiOutcome: identityConfidence === "HIGH" ? "NOT_USED" : "SAME_PRODUCT",
    reason: "test",
  });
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

        return { accepted: true, identityConfidence: "HIGH", aiOutcome: "NOT_USED", reason: "test" };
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
      matchCandidate: async (): Promise<RetailMatchDecision> => ({ accepted: false, identityConfidence: "LOW", aiOutcome: "NOT_USED", reason: "different product" }),
    });

    const result = await provider.fetchObservations(REAIM_QUERY);

    expect(result.observations).toHaveLength(0);
  });
});

const RAZER_QUERY: MarketPriceQuery = { brand: "razer", model: "barracuda x", shopeeTitle: "Razer Barracuda X" };

function discoveredUrl(url: string, title = "Razer Barracuda X Wireless Gaming Headset"): DiscoveredUrlCandidate {
  return { title, url, domain: new URL(url).hostname, discoveredAt: "2026-01-01T00:00:00.000Z" };
}

function fakeUrlDiscoveryProvider(candidates: DiscoveredUrlCandidate[]): RetailUrlDiscoveryProvider {
  return { providerName: "fake-discovery", discoverCandidateUrls: async () => ({ candidates }) };
}

function makeFetchCandidatePage(
  pricesByUrl: Record<string, number>,
  titlesByUrl: Record<string, string> = {},
  confirmationByUrl: Record<string, "confirmed_product" | "probable_product"> = {}
) {
  return async (params: FetchRetailProductParams): Promise<FetchRetailProductResult> => {
    const price = pricesByUrl[params.url];

    if (price === undefined) {
      return { ok: false, reason: "fetch_failed" };
    }

    return {
      ok: true,
      candidate: {
        merchant: params.merchantName,
        title: titlesByUrl[params.url] ?? "Razer Barracuda X Wireless Gaming Headset",
        url: params.url,
        currentPrice: price,
        currency: "MYR",
        availability: "in_stock",
        capturedAt: "2026-01-01T00:00:00.000Z",
        pageConfirmation: confirmationByUrl[params.url] ?? "confirmed_product",
      },
    };
  };
}

describe("createMalaysiaRetailBenchmarkProvider — discovery summary diagnostics (task Part B section 10)", () => {
  function captureDiscoverySummaryLogs(): { logs: unknown[][]; restore: () => void } {
    const logs: unknown[][] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      if (args[0] === "[shopee-market-discovery]") {
        logs.push(args);
      }
    });

    return { logs, restore: () => spy.mockRestore() };
  }

  it("logs an ACCEPTED discovery summary with the compact query identity when a candidate is accepted", async () => {
    const url = "https://machines.com.my/razer-barracuda-x";
    const capture = captureDiscoverySummaryLogs();

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url)]),
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 319 }),
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(["machines.com.my"]),
    });

    await provider.fetchObservations(RAZER_QUERY);
    capture.restore();

    // Query #1's own summary (query #2 also runs since a single observation
    // never reaches MIN_CREDIBLE_OBSERVATIONS — this test only asserts
    // query #1's summary, the one where the candidate was actually
    // accepted).
    const [, summary] = capture.logs[0] as [string, Record<string, unknown>];

    expect(summary.query).toBe("razer barracuda x");
    expect(summary.provider).toBe("tavily");
    expect(summary.resultCount).toBe(1);
    expect(summary.acceptedCandidateCount).toBe(1);
    expect(summary.finalObservationCount).toBe(1);
    expect(summary.finalReason).toBe("ACCEPTED");
  });

  it("logs DOMAIN_FILTERED when Tavily's own query returns zero usable candidates", async () => {
    const capture = captureDiscoverySummaryLogs();

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([]),
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(),
    });

    await provider.fetchObservations(RAZER_QUERY);
    capture.restore();

    // Two calls (query #1 and #2), both DOMAIN_FILTERED — Tavily itself found nothing.
    expect(capture.logs.length).toBeGreaterThan(0);
    for (const [, summary] of capture.logs as [string, Record<string, unknown>][]) {
      expect(summary.finalReason).toBe("DOMAIN_FILTERED");
      expect(summary.acceptedCandidateCount).toBe(0);
    }
  });

  it("logs PRICE_EXTRACTION_FAILED when every discovered candidate fails page extraction", async () => {
    const url = "https://machines.com.my/razer-barracuda-x";
    const capture = captureDiscoverySummaryLogs();

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url)]),
      fetchCandidatePage: async (): Promise<FetchRetailProductResult> => ({ ok: false, reason: "no_price" }),
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(),
    });

    await provider.fetchObservations(RAZER_QUERY);
    capture.restore();

    const firstQuerySummary = capture.logs[0][1] as Record<string, unknown>;

    expect(firstQuerySummary.rejectedCandidateCount).toBe(1);
    expect(firstQuerySummary.finalReason).toBe("PRICE_EXTRACTION_FAILED");
  });

  it("never logs the full discovered URL, a Tavily snippet, or an API key — query stays the short compact identity only", async () => {
    const url = "https://machines.com.my/razer-barracuda-x?utm_source=tavily&secret=abc123";
    const capture = captureDiscoverySummaryLogs();

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url, "Razer Barracuda X - RM999 Best Price Today!")]),
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 319 }),
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(["machines.com.my"]),
    });

    await provider.fetchObservations(RAZER_QUERY);
    capture.restore();

    const loggedText = JSON.stringify(capture.logs);

    expect(loggedText).not.toContain("utm_source");
    expect(loggedText).not.toContain("secret=abc123");
    expect(loggedText).not.toContain("RM999");
  });
});

const NOVATEQ_QUERY: MarketPriceQuery = {
  brand: null,
  model: null,
  possibleBrand: "NOVATEQ",
  possibleModel: "X500 Portable Air Cooler 5L",
  shopeeTitle: "NOVATEQ X500 Portable Air Cooler 5L",
};

const GENERIC_QUERY: MarketPriceQuery = {
  brand: null,
  model: null,
  possibleBrand: null,
  possibleModel: null,
  shopeeTitle: "Special Offer",
};

function rejectMatcher() {
  return async (): Promise<RetailMatchDecision> => ({
    accepted: false,
    identityConfidence: "LOW",
    aiOutcome: "NOT_USED",
    reason: "test rejection",
  });
}

describe("createMalaysiaRetailBenchmarkProvider — unknown-brand discovery eligibility (production bug fix: task section 7 A-G)", () => {
  it("A: a KNOWN brand still runs discovery exactly as before", async () => {
    const url = "https://machines.com.my/razer-barracuda-x";
    const discoverCandidateUrls = vi.fn(async () => ({ candidates: [discoveredUrl(url)] }));

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: { providerName: "fake", discoverCandidateUrls },
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 319 }),
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(["machines.com.my"]),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    expect(discoverCandidateUrls).toHaveBeenCalled();
    expect(result.observations).toHaveLength(1);
  });

  it("B: an UNKNOWN brand with a distinctive title/model still runs discovery (Tavily is actually queried) via possibleBrand/possibleModel", async () => {
    const url = "https://coolers.com.my/novateq-x500";
    const discoverCandidateUrls = vi.fn(async (_discoveryQuery: { brand: string | null; model: string | null }) => ({ candidates: [] }));

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: { providerName: "fake", discoverCandidateUrls },
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 199 }),
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(),
    });

    await provider.fetchObservations(NOVATEQ_QUERY);

    expect(discoverCandidateUrls).toHaveBeenCalled();
    // The compact query text is built from possibleBrand/possibleModel, not left blank.
    const [firstCallQuery] = discoverCandidateUrls.mock.calls[0];

    expect(firstCallQuery.brand).toBe("NOVATEQ");
  });

  it("C: an UNKNOWN brand with a generic title (no possibleBrand at all) never wastes a Tavily call", async () => {
    const discoverCandidateUrls = vi.fn(async () => ({ candidates: [] }));

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: { providerName: "fake", discoverCandidateUrls },
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(),
    });

    await provider.fetchObservations(GENERIC_QUERY);

    expect(discoverCandidateUrls).not.toHaveBeenCalled();
  });

  it("D: an unknown-brand candidate that is actually a DIFFERENT product is rejected — strict matching is never weakened", async () => {
    const url = "https://coolers.com.my/some-other-cooler";

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url, "Some Other Brand Air Cooler 10L")]),
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 89 }, { [url]: "Some Other Brand Air Cooler 10L" }),
      matchCandidate: rejectMatcher(),
      listKnownRetailerHostnames: async () => new Set(),
    });

    const result = await provider.fetchObservations(NOVATEQ_QUERY);

    expect(result.observations).toHaveLength(0);
  });

  it("E: an unknown-brand candidate that IS the exact same product is accepted after existing strict matching", async () => {
    const url = "https://coolers.com.my/novateq-x500";

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url, "NOVATEQ X500 Portable Air Cooler 5L")]),
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 199 }, { [url]: "NOVATEQ X500 Portable Air Cooler 5L" }),
      matchCandidate: acceptAllMatcher("HIGH"),
      // Known/onboarded retailer — isolates THIS test to unknown-BRAND
      // discovery specifically, without also depending on
      // unknown-retailer-verification.ts's separate (unchanged) URL-shape
      // heuristics.
      listKnownRetailerHostnames: async () => new Set(["coolers.com.my"]),
    });

    const result = await provider.fetchObservations(NOVATEQ_QUERY);

    expect(result.observations).toHaveLength(1);
    expect(result.observations[0].price).toBe(199);
  });

  it("F: Tavily query limits are unchanged — an unknown-brand query never exceeds MAX_TAVILY_SEARCHES (2) discovery calls", async () => {
    const discoverCandidateUrls = vi.fn(async () => ({ candidates: [] }));

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: { providerName: "fake", discoverCandidateUrls },
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(),
    });

    await provider.fetchObservations(NOVATEQ_QUERY);

    expect(discoverCandidateUrls.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("G: the DESSINI fixture (a KNOWN brand, kept in KNOWN_BRANDS) still reaches market discovery end-to-end", async () => {
    const identity = extractShopeeProductIdentity(
      "DESSINI ITALY Auto Ignition Dual Fuel Gas Cooker Butane Propane LPG Hob Burner Cooktop Tabletop Portable Picnic Stove"
    );

    expect(identity.brand).toBe("dessini");
    expect(identity.confidence).not.toBe("LOW");

    const url = "https://dessini.com.my/dual-fuel-gas-cooker";
    const discoverCandidateUrls = vi.fn(async () => ({ candidates: [discoveredUrl(url, "DESSINI Dual Fuel Gas Cooker")] }));

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: { providerName: "fake", discoverCandidateUrls },
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 519 }, { [url]: "DESSINI Dual Fuel Gas Cooker" }),
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(),
    });

    const result = await provider.fetchObservations({
      brand: identity.brand,
      model: identity.model,
      possibleBrand: identity.possibleBrand,
      possibleModel: identity.possibleModel,
      shopeeTitle: "DESSINI ITALY Auto Ignition Dual Fuel Gas Cooker Butane Propane LPG Hob Burner Cooktop Tabletop Portable Picnic Stove",
    });

    expect(discoverCandidateUrls).toHaveBeenCalled();
    expect(result.observations).toHaveLength(1);
  });
});

describe("createMalaysiaRetailBenchmarkProvider — broad web-discovery stage", () => {
  // Test E: a search snippet's RM price is NEVER used as evidence — only the fetched/extracted page's own price becomes the observation.
  it("E: a search snippet mentioning RM999 never becomes the observed price — only the fetched page's real price does", async () => {
    const url = "https://machines.com.my/razer-barracuda-x";
    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url, "Razer Barracuda X - RM999 Best Price Today!")]),
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 319 }),
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(["machines.com.my"]),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    expect(result.observations).toHaveLength(1);
    expect(result.observations[0].price).toBe(319);
    expect(result.observations[0].price).not.toBe(999);
  });

  // Test H: a discovered candidate is actually fetched, and the page extractor's own price is what verifies/produces the observation.
  it("H: fetches the discovered candidate URL for real and uses the extractor's verified price", async () => {
    const url = "https://machines.com.my/razer-barracuda-x";
    const fetchCandidatePage = vi.fn(makeFetchCandidatePage({ [url]: 319 }));

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url)]),
      fetchCandidatePage,
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(["machines.com.my"]),
    });

    await provider.fetchObservations(RAZER_QUERY);

    expect(fetchCandidatePage).toHaveBeenCalledWith(expect.objectContaining({ url }));
  });

  // Test I: candidate page extraction fails -> discarded.
  it("I: a candidate whose page fetch/extraction fails is discarded, never entering observations", async () => {
    const url = "https://machines.com.my/razer-barracuda-x";
    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url)]),
      fetchCandidatePage: async (): Promise<FetchRetailProductResult> => ({ ok: false, reason: "no_price" }),
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    expect(result.observations).toHaveLength(0);
  });

  // Test J: stops fetching further discovered candidates once 3 credible retailers have been verified.
  it("J: stops fetching further discovered candidates once 3 credible retailers have been verified", async () => {
    const urls = [1, 2, 3, 4, 5].map((i) => `https://retailer${i}.com.my/razer-barracuda-x`);
    const fetchCandidatePage = vi.fn(makeFetchCandidatePage(Object.fromEntries(urls.map((u) => [u, 319]))));

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider(urls.map((u) => discoveredUrl(u))),
      fetchCandidatePage,
      matchCandidate: acceptAllMatcher(),
      // All 5 are already-onboarded/known retailers here — this test is
      // about the STOP-AFTER-3 bound, not credibility classification (see
      // the dedicated credibility describe block below for that).
      listKnownRetailerHostnames: async () => new Set(urls.map((u) => new URL(u).hostname)),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    expect(fetchCandidatePage.mock.calls.length).toBe(3);
    expect(result.observations).toHaveLength(3);
  });

  // Test K: an already-sufficient (>=3 credible) cached benchmark makes zero web-discovery (and zero sitemap-acquisition) calls.
  it("K: existing cached HIGH benchmark (>=3 credible) triggers zero web-discovery calls", async () => {
    const cachedObservations: MarketPriceObservation[] = [1, 2, 3].map((i) => ({
      merchantName: `Retailer ${i}`,
      productTitle: null,
      price: 319 + i,
      url: `https://retailer${i}.my/p`,
      availability: "in_stock",
      sourceType: "ESTABLISHED_RETAILER",
      observedAt: "2026-01-01T00:00:00.000Z",
      identityConfidence: "HIGH",
    }));
    const discoverCandidateUrls = vi.fn(async () => ({ candidates: [] }));
    const acquireCandidates = vi.fn(async () => ({ candidates: [] }));

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: cachedObservations }),
      acquisitionProvider: { providerName: "fake", acquireCandidates },
      urlDiscoveryProvider: { providerName: "fake-discovery", discoverCandidateUrls },
    });

    await provider.fetchObservations(RAZER_QUERY);

    expect(acquireCandidates).not.toHaveBeenCalled();
    expect(discoverCandidateUrls).not.toHaveBeenCalled();
  });

  // Test G: a discovered but genuinely different product (Razer Kraken X, not Barracuda X) is rejected by the real matcher.
  it("G: a discovered but unrelated product (Razer Kraken X) is rejected by the real matcher, never entering observations", async () => {
    const url = "https://machines.com.my/razer-kraken-x";

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url, "Razer Kraken X Gaming Headset")]),
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 199 }, { [url]: "Razer Kraken X Gaming Headset" }),
      matchCandidate: (shopeeTitle: string, candidateTitle: string, q) => matchRetailCandidate(shopeeTitle, candidateTitle, q, { resolveAmbiguous: async () => "DIFFERENT_PRODUCT" }),
      listKnownRetailerHostnames: async () => new Set(),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    expect(result.observations).toHaveLength(0);
  });

  // Test O: every accepted observation carries its exact source URL.
  it("O: every accepted discovered observation carries its exact source URL", async () => {
    const url = "https://machines.com.my/razer-barracuda-x";
    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url)]),
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 319 }),
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(["machines.com.my"]),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    expect(result.observations[0].url).toBe(url);
  });

  // Test Y (section 16): official Razer MY page + a known Malaysian retailer + a genuinely verified unknown
  // retailer — Shopee (blocklist), the review article (non-commerce content), and the unrelated BlackShark
  // (identity mismatch) are all excluded. Tavily's own misleading snippet prices (RM999-shaped) must never
  // enter the benchmark — only the independently fetched pages' real prices (349/319/329) may.
  it("Y: Razer Barracuda X production-shaped Tavily fixture -> benchmark produced from 3 independently verified pages, query #2 never called", async () => {
    const officialUrl = "https://www.razer.com/my-en/gaming-headsets/razer-barracuda-x";
    const knownUrl = "https://machines.com.my/products/razer-barracuda-x";
    const unknownUrl = "https://coolgadgets.com.my/product/razer-barracuda-x";
    const blackSharkUrl = "https://distinctdomain.com.my/products/razer-blackshark-v2-x";
    const shopeeUrl = "https://shopee.com.my/Razer-Barracuda-X-i.1.1";
    const reviewUrl = "https://techsite.my/blog/razer-barracuda-x-review";

    const rawResults: TavilyWebResult[] = [
      { title: "Razer Barracuda X Wireless Gaming Headset | Razer Malaysia", url: officialUrl, content: "Buy now for RM999 — misleading Tavily snippet, never trusted" },
      { title: "Razer Barracuda X Wireless Gaming Headset - Machines", url: knownUrl, content: "RM299 best price — misleading Tavily snippet, never trusted" },
      { title: "Razer Barracuda X Gaming Headset - Buy Online", url: unknownUrl, content: "RM199 clearance — misleading Tavily snippet, never trusted" },
      { title: "Razer BlackShark V2 X Gaming Headset", url: blackSharkUrl, content: "RM199" },
      { title: "Razer Barracuda X - Shopee Malaysia", url: shopeeUrl, content: "RM249 on Shopee" },
      { title: "Razer Barracuda X Review - Is It Worth It?", url: reviewUrl, content: "In our review, we found it retails around RM280" },
    ];

    const search = vi.fn(async (): Promise<TavilySearchResult> => ({ status: "ok", results: rawResults, latencyMs: 5 }));

    const fetchCandidatePage = vi.fn(
      makeFetchCandidatePage(
        { [officialUrl]: 349, [knownUrl]: 319, [unknownUrl]: 329, [blackSharkUrl]: 199 },
        {
          [officialUrl]: "Razer Barracuda X Wireless Gaming Headset",
          [knownUrl]: "Razer Barracuda X Wireless Gaming Headset",
          [unknownUrl]: "Razer Barracuda X Gaming Headset",
          [blackSharkUrl]: "Razer BlackShark V2 X Gaming Headset",
        }
      )
    );

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: createTavilyRetailUrlDiscoveryProvider({ search }),
      fetchCandidatePage,
      matchCandidate: (shopeeTitle: string, candidateTitle: string, q) => matchRetailCandidate(shopeeTitle, candidateTitle, q, { resolveAmbiguous: async () => "DIFFERENT_PRODUCT" }),
      // machines.com.my is an already-onboarded (Retailer Scout) retailer in
      // this fixture — an admin has vetted it, so it's trusted KNOWN_RETAILER
      // evidence; coolgadgets.com.my is genuinely unknown, and must clear the
      // full VERIFIED_UNKNOWN_RETAILER gate on its own merits.
      listKnownRetailerHostnames: async () => new Set(["machines.com.my"]),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    // Query #1 alone reached sufficient evidence (3 credible) -> query #2 MUST NOT be called.
    expect(search).toHaveBeenCalledTimes(1);

    // Shopee/review were excluded before ever being fetched; BlackShark was fetched (discovery has no identity opinion) but rejected by matching.
    expect(fetchCandidatePage).not.toHaveBeenCalledWith(expect.objectContaining({ url: shopeeUrl }));
    expect(fetchCandidatePage).not.toHaveBeenCalledWith(expect.objectContaining({ url: reviewUrl }));

    const acceptedUrls = result.observations.map((o) => o.url);

    expect(acceptedUrls).toContain(officialUrl);
    expect(acceptedUrls).toContain(knownUrl);
    expect(acceptedUrls).toContain(unknownUrl);
    expect(acceptedUrls).not.toContain(blackSharkUrl);
    expect(acceptedUrls).not.toContain(shopeeUrl);
    expect(acceptedUrls).not.toContain(reviewUrl);

    // Tavily's misleading snippet prices (RM999/RM299/RM199) never entered
    // the benchmark — only the independently fetched, real page prices did.
    const prices = result.observations.map((o) => o.price).sort((a, b) => a - b);
    expect(prices).toEqual([319, 329, 349]);

    // The official Razer MY page's RM349 is its CURRENT selling price, never
    // explicitly labelled RRP by this pipeline — it becomes a truthful
    // AUTHORIZED_RETAILER current-price observation, NOT OFFICIAL_MY_RRP.
    const officialObservation = result.observations.find((o) => o.url === officialUrl);
    expect(officialObservation?.sourceType).toBe("AUTHORIZED_RETAILER");
    const knownObservation = result.observations.find((o) => o.url === knownUrl);
    expect(knownObservation?.sourceType).toBe("AUTHORIZED_RETAILER");
    const unknownObservation = result.observations.find((o) => o.url === unknownUrl);
    expect(unknownObservation?.sourceType).toBe("VERIFIED_UNKNOWN_RETAILER");

    const benchmark = computeMarketBenchmark(result.observations);

    expect(benchmark.status).toBe("ok");
    // officialRrp MUST remain null — this pipeline never fabricates an RRP
    // claim from a plain current-selling-price page.
    expect(benchmark.officialRrp).toBeNull();
    expect(benchmark.medianRetailPrice).toBe(329);
    expect(benchmark.lowestRetailPrice).toBe(319);
    expect(benchmark.retailerCount).toBe(3);
    // Trust-weighted: 2 trusted (official + known) + 1 verified-unknown -> MEDIUM, never HIGH from the unknown alone.
    expect(benchmark.confidence).toBe("MEDIUM");

    // Shopee RM274.88 vs median RM329 -> real savings RM54.12, ~16.45% discount.
    const shopeePrice = 274.88;
    const savings = Math.round((benchmark.medianRetailPrice! - shopeePrice) * 100) / 100;
    const discountPercent = Math.round((savings / benchmark.medianRetailPrice!) * 100 * 100) / 100;

    expect(savings).toBeCloseTo(54.12, 2);
    expect(discountPercent).toBeCloseTo(16.45, 1);
  });

  // Section 17: query #1 alone is insufficient (only 1 valid source) -> query #2 runs and finds more; total Tavily calls = 2, never more.
  it("second search: query #1 alone is insufficient -> query #2 runs and contributes additional verified retailers (2 Tavily calls total, never more)", async () => {
    const query1OnlyUrl = "https://machines.com.my/product/razer-barracuda-x";
    const query2UrlA = "https://gamerstore.com.my/product/razer-barracuda-x";
    const query2UrlB = "https://techbargain.com.my/product/razer-barracuda-x";

    const searchResultsByQuery = new Map<string, TavilyWebResult[]>([
      ["price", [{ title: "Razer Barracuda X - Machines", url: query1OnlyUrl, content: "RM319" }]],
      [
        "buy",
        [
          { title: "Razer Barracuda X - Gamer Store", url: query2UrlA, content: "RM329" },
          { title: "Razer Barracuda X - Tech Bargain", url: query2UrlB, content: "RM339" },
        ],
      ],
    ]);

    const search = vi.fn(async (input: { query: string }): Promise<TavilySearchResult> => {
      const key = input.query.includes("buy") ? "buy" : "price";

      return { status: "ok", results: searchResultsByQuery.get(key) ?? [], latencyMs: 5 };
    });

    const fetchCandidatePage = makeFetchCandidatePage(
      { [query1OnlyUrl]: 319, [query2UrlA]: 329, [query2UrlB]: 339 },
      {
        [query1OnlyUrl]: "Razer Barracuda X Wireless Gaming Headset",
        [query2UrlA]: "Razer Barracuda X Wireless Gaming Headset",
        [query2UrlB]: "Razer Barracuda X Wireless Gaming Headset",
      }
    );

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: createTavilyRetailUrlDiscoveryProvider({ search }),
      fetchCandidatePage,
      matchCandidate: acceptAllMatcher("HIGH"),
      listKnownRetailerHostnames: async () => new Set(["machines.com.my", "gamerstore.com.my", "techbargain.com.my"]),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    expect(search).toHaveBeenCalledTimes(2);

    const acceptedUrls = result.observations.map((o) => o.url);

    expect(acceptedUrls).toContain(query1OnlyUrl);
    expect(acceptedUrls).toContain(query2UrlA);
    expect(acceptedUrls).toContain(query2UrlB);

    const benchmark = computeMarketBenchmark(result.observations);

    expect(benchmark.retailerCount).toBe(3);
    expect(benchmark.confidence).toBe("HIGH");
  });
});

describe("createMalaysiaRetailBenchmarkProvider — credibility semantics fix (official brand price vs. RRP, unknown domains)", () => {
  // Test C: an official brand domain exposing only a current selling price is NOT automatically OFFICIAL_MY_RRP.
  it("C: the official Razer MY domain's current selling price becomes AUTHORIZED_RETAILER evidence, never OFFICIAL_MY_RRP", async () => {
    const url = "https://www.razer.com/my-en/gaming-headsets/razer-barracuda-x";
    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url, "Razer Barracuda X | Razer Malaysia")]),
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 363 }),
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    expect(result.observations).toHaveLength(1);
    expect(result.observations[0].sourceType).toBe("AUTHORIZED_RETAILER");
    expect(result.observations[0].price).toBe(363);

    const benchmark = computeMarketBenchmark(result.observations);

    expect(benchmark.officialRrp).toBeNull();
  });

  // Test D: even when everything about the discovered candidate SUGGESTS an explicit RRP label, officialRrp is never fabricated from it —
  // this pipeline cannot currently distinguish "explicitly labelled RRP" from "current selling price" without touching frozen page-fetching code,
  // and it fails safe (null) rather than guessing. A documented, reported limitation, not a bug.
  it("D: officialRrp stays null even when the discovered title itself claims 'RRP' — snippets are never evidence and the page fetch primitive doesn't yet expose a distinct RRP field", async () => {
    const url = "https://www.razer.com/my-en/gaming-headsets/razer-barracuda-x";
    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url, "Razer Barracuda X - RRP RM399 | Razer Malaysia")]),
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 399 }),
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);
    const benchmark = computeMarketBenchmark(result.observations);

    expect(benchmark.officialRrp).toBeNull();
    expect(result.observations[0].sourceType).toBe("AUTHORIZED_RETAILER");
  });

  // Test F: 1 known retailer + 5 unknown discovered stores -> confidence reflects only the 1 trusted retailer.
  it("F: 1 known retailer plus 5 unknown discovered stores -> confidence based on the 1 trusted retailer only", async () => {
    const knownUrl = "https://machines.com.my/razer-barracuda-x";
    const unknownUrls = [1, 2, 3, 4, 5].map((i) => `https://unknownstore${i}.com.my/razer-barracuda-x`);
    const allUrls = [knownUrl, ...unknownUrls];

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider(allUrls.map((u) => discoveredUrl(u))),
      fetchCandidatePage: makeFetchCandidatePage(Object.fromEntries(allUrls.map((u) => [u, 319]))),
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(["machines.com.my"]),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    expect(result.observations).toHaveLength(1);
    expect(result.observations[0].url).toBe(knownUrl);

    const benchmark = computeMarketBenchmark(result.observations);

    expect(benchmark.retailerCount).toBe(1);
    expect(benchmark.confidence).toBe("LOW");
    expect(benchmark.confidence).not.toBe("HIGH");
  });

  // Test G: 3 known retailers -> HIGH confidence, entirely from trusted sources.
  it("G: 3 known onboarded retailers -> HIGH confidence", async () => {
    const urls = [1, 2, 3].map((i) => `https://retailer${i}.com.my/razer-barracuda-x`);

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider(urls.map((u) => discoveredUrl(u))),
      fetchCandidatePage: makeFetchCandidatePage(Object.fromEntries(urls.map((u) => [u, 319]))),
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(urls.map((u) => new URL(u).hostname)),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);
    const benchmark = computeMarketBenchmark(result.observations);

    expect(benchmark.retailerCount).toBe(3);
    expect(benchmark.confidence).toBe("HIGH");
  });

  // Test H: a compelling, price-bearing search snippet from an UNKNOWN domain is never evidence, regardless of how convincing it sounds.
  it("H: an unknown domain's search snippet claiming a specific price is discarded entirely — never fetched into trusted evidence just because it's plausible", async () => {
    const knownUrl = "https://machines.com.my/razer-barracuda-x";
    const unknownUrl = "https://totally-legit-shop.com.my/razer-barracuda-x";

    const fetchCandidatePage = vi.fn(makeFetchCandidatePage({ [knownUrl]: 319, [unknownUrl]: 329 }));

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([
        discoveredUrl(knownUrl, "Razer Barracuda X Wireless Gaming Headset"),
        discoveredUrl(unknownUrl, "Razer Barracuda X - Best Malaysia Price RM329, Official Store, Buy Now"),
      ]),
      fetchCandidatePage,
      matchCandidate: acceptAllMatcher(),
      listKnownRetailerHostnames: async () => new Set(["machines.com.my"]),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);
    const acceptedUrls = result.observations.map((o) => o.url);

    expect(acceptedUrls).toContain(knownUrl);
    expect(acceptedUrls).not.toContain(unknownUrl);
  });

  // Test B (end-to-end): a genuinely verifiable unknown-domain product page becomes VERIFIED_UNKNOWN_RETAILER evidence, not discarded.
  it("B (end to end): an unknown domain whose page passes every deterministic check becomes VERIFIED_UNKNOWN_RETAILER, never ESTABLISHED_RETAILER/AUTHORIZED_RETAILER", async () => {
    const url = "https://coolgadgets.com.my/product/razer-barracuda-x";

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url)]),
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 329 }, {}, { [url]: "confirmed_product" }),
      matchCandidate: acceptAllMatcher("HIGH"),
      listKnownRetailerHostnames: async () => new Set(),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    expect(result.observations).toHaveLength(1);
    expect(result.observations[0].sourceType).toBe("VERIFIED_UNKNOWN_RETAILER");
    expect(result.observations[0].url).toBe(url);
  });

  // Test J: every accepted observation — trusted AND verified-unknown alike — retains its exact source URL.
  it("J: both a trusted (AUTHORIZED_RETAILER) and a VERIFIED_UNKNOWN_RETAILER observation retain their exact source URLs in the same result", async () => {
    const knownUrl = "https://machines.com.my/product/razer-barracuda-x";
    const unknownUrl = "https://coolgadgets.com.my/product/razer-barracuda-x";

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(knownUrl), discoveredUrl(unknownUrl)]),
      fetchCandidatePage: makeFetchCandidatePage({ [knownUrl]: 319, [unknownUrl]: 329 }),
      matchCandidate: acceptAllMatcher("HIGH"),
      listKnownRetailerHostnames: async () => new Set(["machines.com.my"]),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    const known = result.observations.find((o) => o.sourceType === "AUTHORIZED_RETAILER");
    const unknown = result.observations.find((o) => o.sourceType === "VERIFIED_UNKNOWN_RETAILER");

    expect(known?.url).toBe(knownUrl);
    expect(unknown?.url).toBe(unknownUrl);
    expect(known?.url.length).toBeGreaterThan(0);
    expect(unknown?.url.length).toBeGreaterThan(0);
  });

  // The section-7 worked example: official RM349 + known A RM319 + genuinely-unknown-but-verified retailers RM329/RM339.
  // Only 3 of the 4 discovered candidates are actually fetched — the existing, UNCHANGED "stop once 3 credible
  // observations exist" cost-control bound (from an earlier phase) fires after official+known+unknownB, before
  // unknownC is ever reached. That bound is deliberately untouched by this fix; it just means this worked example's
  // 4th source is cost-control-skipped in practice, same as it would be for a 4th KNOWN retailer.
  it("Razer worked example: official + 1 known + verified-unknown -> all contribute, confidence is MEDIUM (only 2 trusted sources)", async () => {
    const officialUrl = "https://www.razer.com/my-en/gaming-headsets/razer-barracuda-x";
    const knownUrl = "https://machines.com.my/product/razer-barracuda-x";
    const unknownBUrl = "https://coolgadgets.com.my/product/razer-barracuda-x";
    const unknownCUrl = "https://budgettech.com.my/product/razer-barracuda-x";

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([
        discoveredUrl(officialUrl, "Razer Barracuda X | Razer Malaysia"),
        discoveredUrl(knownUrl),
        discoveredUrl(unknownBUrl),
        discoveredUrl(unknownCUrl),
      ]),
      fetchCandidatePage: makeFetchCandidatePage({ [officialUrl]: 349, [knownUrl]: 319, [unknownBUrl]: 329, [unknownCUrl]: 339 }),
      matchCandidate: acceptAllMatcher("HIGH"),
      listKnownRetailerHostnames: async () => new Set(["machines.com.my"]),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);
    const bySourceType = (type: string) => result.observations.filter((o) => o.sourceType === type);

    expect(bySourceType("AUTHORIZED_RETAILER")).toHaveLength(2); // official + known
    expect(bySourceType("VERIFIED_UNKNOWN_RETAILER").length).toBeGreaterThanOrEqual(1); // at least one verified-unknown contributes

    const benchmark = computeMarketBenchmark(result.observations);

    expect(benchmark.officialRrp).toBeNull();
    expect(benchmark.confidence).toBe("MEDIUM");
    expect(benchmark.medianRetailPrice).not.toBeNull();
  });
});

describe("createMalaysiaRetailBenchmarkProvider — Tavily two-query cost control", () => {
  function queryAwareDiscoveryProvider(byQueryIndex: Record<1 | 2, DiscoveredUrlCandidate[]>): { provider: RetailUrlDiscoveryProvider; discoverCandidateUrls: ReturnType<typeof vi.fn> } {
    const discoverCandidateUrls = vi.fn(async (_query: unknown, options?: { queryIndex?: 1 | 2 }) => ({
      candidates: byQueryIndex[options?.queryIndex ?? 1] ?? [],
    }));

    return { provider: { providerName: "fake-discovery", discoverCandidateUrls }, discoverCandidateUrls };
  }

  // Test I: maximum two Tavily calls, never more, no matter how insufficient evidence remains after query #2.
  it("I: never calls discovery more than twice, even when evidence remains insufficient after query #2", async () => {
    const { provider: urlDiscoveryProvider, discoverCandidateUrls } = queryAwareDiscoveryProvider({
      1: [discoveredUrl("https://q1.com.my/product/razer-barracuda-x")],
      2: [discoveredUrl("https://q2.com.my/product/razer-barracuda-x")],
    });

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider,
      fetchCandidatePage: makeFetchCandidatePage({ "https://q1.com.my/product/razer-barracuda-x": 319, "https://q2.com.my/product/razer-barracuda-x": 329 }),
      matchCandidate: acceptAllMatcher("HIGH"),
      listKnownRetailerHostnames: async () => new Set(),
    });

    await provider.fetchObservations(RAZER_QUERY);

    expect(discoverCandidateUrls).toHaveBeenCalledTimes(2);
  });

  // Test J: query #1 alone already yields sufficient (>=3 credible) evidence -> query #2 MUST NOT be called.
  it("J: query #2 is never called once query #1 alone already yields sufficient evidence", async () => {
    const urls = [1, 2, 3].map((i) => `https://retailer${i}.com.my/product/razer-barracuda-x`);
    const { provider: urlDiscoveryProvider, discoverCandidateUrls } = queryAwareDiscoveryProvider({
      1: urls.map((u) => discoveredUrl(u)),
      2: [discoveredUrl("https://shouldneverbecalled.com.my/product/razer-barracuda-x")],
    });

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider,
      fetchCandidatePage: makeFetchCandidatePage(Object.fromEntries(urls.map((u) => [u, 319]))),
      matchCandidate: acceptAllMatcher("HIGH"),
      listKnownRetailerHostnames: async () => new Set(urls.map((u) => new URL(u).hostname)),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    expect(discoverCandidateUrls).toHaveBeenCalledTimes(1);
    expect(discoverCandidateUrls).toHaveBeenCalledWith(expect.anything(), { queryIndex: 1 });
    expect(result.observations).toHaveLength(3);
  });

  // Test K: query #1 alone is insufficient -> query #2 IS called.
  it("K: query #2 is called when query #1 alone leaves evidence insufficient", async () => {
    const { provider: urlDiscoveryProvider, discoverCandidateUrls } = queryAwareDiscoveryProvider({
      1: [discoveredUrl("https://onlyone.com.my/product/razer-barracuda-x")],
      2: [discoveredUrl("https://another.com.my/product/razer-barracuda-x")],
    });

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider,
      fetchCandidatePage: makeFetchCandidatePage({ "https://onlyone.com.my/product/razer-barracuda-x": 319, "https://another.com.my/product/razer-barracuda-x": 329 }),
      matchCandidate: acceptAllMatcher("HIGH"),
      listKnownRetailerHostnames: async () => new Set(),
    });

    await provider.fetchObservations(RAZER_QUERY);

    expect(discoverCandidateUrls).toHaveBeenCalledTimes(2);
    expect(discoverCandidateUrls).toHaveBeenNthCalledWith(2, expect.anything(), { queryIndex: 2 });
  });

  // Test R: sufficient cached evidence -> zero Tavily discovery calls at all.
  it("R: cached HIGH evidence triggers zero discovery calls (neither query #1 nor #2)", async () => {
    const cachedObservations: MarketPriceObservation[] = [1, 2, 3].map((i) => ({
      merchantName: `Retailer ${i}`,
      productTitle: null,
      price: 319 + i,
      url: `https://retailer${i}.my/p`,
      availability: "in_stock",
      sourceType: "ESTABLISHED_RETAILER",
      observedAt: "2026-01-01T00:00:00.000Z",
      identityConfidence: "HIGH",
    }));
    const { provider: urlDiscoveryProvider, discoverCandidateUrls } = queryAwareDiscoveryProvider({ 1: [], 2: [] });

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: cachedObservations }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider,
    });

    await provider.fetchObservations(RAZER_QUERY);

    expect(discoverCandidateUrls).not.toHaveBeenCalled();
  });
});

describe("createMalaysiaRetailBenchmarkProvider — production incident fix: MEDIUM + AI SAME_PRODUCT must not be re-rejected", () => {
  // Section 9: the exact Razer Barracuda X production-shaped fixture — an unknown Malaysian retailer whose page
  // title is close-but-not-identical to Shopee's (deterministic MEDIUM), DeepSeek confirms SAME_PRODUCT, and the
  // candidate must be allowed to proceed through VERIFIED_UNKNOWN_RETAILER checks and be accepted at its real price.
  it("Razer Barracuda X fixture: an unknown retailer resolved MEDIUM+SAME_PRODUCT by DeepSeek is accepted at RM329, never rejected for being MEDIUM", async () => {
    const url = "https://coolgadgets.com.my/product/razer-barracuda-x";

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url, "Razer Barracuda X Wireless Gaming Mouse Headset Combo")]),
      // Fetched page title is real but different enough from the Shopee title that deterministic matching only reaches MEDIUM.
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 329 }, { [url]: "Razer Barracuda X Wireless Gaming Headset - Malaysia Edition" }),
      matchCandidate: (shopeeTitle: string, candidateTitle: string, q) => matchRetailCandidate(shopeeTitle, candidateTitle, q, { resolveAmbiguous: async () => "SAME_PRODUCT" }),
      listKnownRetailerHostnames: async () => new Set(),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    expect(result.observations).toHaveLength(1);
    expect(result.observations[0].sourceType).toBe("VERIFIED_UNKNOWN_RETAILER");
    // Test H: the price is the actual fetched page price — never a Tavily/DeepSeek value (neither ever supplies one).
    expect(result.observations[0].price).toBe(329);
  });

  // Test I: safe diagnostics expose no API key, snippet, raw HTML, or tracking query values.
  it("I: candidate/observation diagnostic logs never contain API keys, snippets, or full URLs with query strings", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const url = "https://coolgadgets.com.my/product/razer-barracuda-x?utm_source=tavily&fbclid=SENSITIVE_TRACKING_TOKEN";
    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([discoveredUrl(url, "Razer Barracuda X Wireless Gaming Headset")]),
      fetchCandidatePage: makeFetchCandidatePage({ [url]: 329 }),
      matchCandidate: acceptAllMatcher("HIGH"),
      listKnownRetailerHostnames: async () => new Set(),
    });

    await provider.fetchObservations(RAZER_QUERY);

    const loggedText = logSpy.mock.calls.map((call) => JSON.stringify(call)).join("\n");

    expect(loggedText).not.toContain("SENSITIVE_TRACKING_TOKEN");
    expect(loggedText).not.toContain("utm_source");
    expect(loggedText).not.toContain("fbclid");
    expect(loggedText).not.toContain("?");
    expect(loggedText).not.toContain("api_key");
    expect(loggedText).not.toContain("Authorization");

    const candidateLogCall = logSpy.mock.calls.find((call) => call[0] === "[retail-discovery-candidate]");
    expect(candidateLogCall).toBeDefined();
    const loggedPayload = candidateLogCall?.[1] as Record<string, unknown>;
    expect(loggedPayload.domain).toBe("coolgadgets.com.my");

    logSpy.mockRestore();
  });
});

describe("createMalaysiaRetailBenchmarkProvider — known retailer URL reuse (task Part B section 13/14, tests L/M/N)", () => {
  const knownUrl = "https://machines.com.my/razer-barracuda-x";

  it("M: previously-accepted known URLs alone already reach 3 credible observations -> Tavily is never called", async () => {
    const knownUrls = [1, 2, 3].map((i) => `https://retailer${i}.com.my/razer-barracuda-x`);
    const discoverCandidateUrls = vi.fn(async () => ({ candidates: [] }));

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: { providerName: "fake-discovery", discoverCandidateUrls },
      fetchCandidatePage: makeFetchCandidatePage(Object.fromEntries(knownUrls.map((u) => [u, 319]))),
      matchCandidate: acceptAllMatcher("HIGH"),
      listKnownRetailerHostnames: async () => new Set(knownUrls.map((u) => new URL(u).hostname)),
    });

    const result = await provider.fetchObservations({
      ...RAZER_QUERY,
      knownRetailerUrls: knownUrls.map((u) => ({ url: u, merchantName: new URL(u).hostname })),
    });

    expect(discoverCandidateUrls).not.toHaveBeenCalled();
    expect(result.observations).toHaveLength(3);
  });

  it("N: known URLs alone are insufficient -> Tavily fallback still runs to make up the shortfall", async () => {
    const tavilyUrl = "https://gamerstore.com.my/razer-barracuda-x";
    const discoverCandidateUrls = vi.fn(async () => ({ candidates: [discoveredUrl(tavilyUrl)] }));

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: { providerName: "fake-discovery", discoverCandidateUrls },
      fetchCandidatePage: makeFetchCandidatePage({ [knownUrl]: 319, [tavilyUrl]: 329 }),
      matchCandidate: acceptAllMatcher("HIGH"),
      listKnownRetailerHostnames: async () => new Set(["machines.com.my", "gamerstore.com.my"]),
    });

    const result = await provider.fetchObservations({
      ...RAZER_QUERY,
      knownRetailerUrls: [{ url: knownUrl, merchantName: "machines.com.my" }],
    });

    expect(discoverCandidateUrls).toHaveBeenCalled();
    expect(result.observations.map((o) => o.url)).toEqual(expect.arrayContaining([knownUrl, tavilyUrl]));
  });

  it("a known URL that now fails to fetch is simply dropped, never blocking the rest of the cascade", async () => {
    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([]),
      fetchCandidatePage: async () => ({ ok: false, reason: "fetch_failed" }),
      matchCandidate: acceptAllMatcher("HIGH"),
      listKnownRetailerHostnames: async () => new Set(),
    });

    const result = await provider.fetchObservations({
      ...RAZER_QUERY,
      knownRetailerUrls: [{ url: knownUrl, merchantName: "machines.com.my" }],
    });

    expect(result.observations).toHaveLength(0);
  });

  it("known URLs already present in the cache are not re-fetched a second time", async () => {
    const fetchCandidatePage = vi.fn(makeFetchCandidatePage({ [knownUrl]: 319 }));

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({
        observations: [
          {
            merchantName: "Machines",
            productTitle: "Razer Barracuda X Wireless Gaming Headset",
            price: 319,
            url: knownUrl,
            availability: "in_stock",
            sourceType: "AUTHORIZED_RETAILER",
            observedAt: "2026-01-01T00:00:00.000Z",
            identityConfidence: "HIGH",
          },
        ],
      }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([]),
      fetchCandidatePage,
      matchCandidate: acceptAllMatcher("HIGH"),
      listKnownRetailerHostnames: async () => new Set(["machines.com.my"]),
    });

    await provider.fetchObservations({
      ...RAZER_QUERY,
      knownRetailerUrls: [{ url: knownUrl, merchantName: "machines.com.my" }],
    });

    expect(fetchCandidatePage).not.toHaveBeenCalled();
  });
});

describe("createMalaysiaRetailBenchmarkProvider — DeepSeek product-match cache (task Part B section 16, tests S/T/U)", () => {
  const ambiguousUrl = "https://coolgadgets.com.my/product/razer-barracuda-x";
  // Deliberately brand-only (no literal "barracuda x" substring) so the
  // deterministic classifier lands on MEDIUM, not HIGH — otherwise this
  // candidate would never reach the AI/cache branch at all, and the test
  // would pass for the wrong reason.
  const ambiguousTitle = "Razer Wireless Gaming Headset - Malaysia Edition";

  it("T: a known URL whose title is unchanged and was previously AI-confirmed SAME_PRODUCT skips a second DeepSeek call", async () => {
    const resolveAmbiguous = vi.fn(async () => "SAME_PRODUCT" as const);

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([]),
      fetchCandidatePage: makeFetchCandidatePage({ [ambiguousUrl]: 329 }, { [ambiguousUrl]: ambiguousTitle }),
      matchCandidate: (shopeeTitle, candidateTitle, q, options) => matchRetailCandidate(shopeeTitle, candidateTitle, q, { ...options, resolveAmbiguous }),
      listKnownRetailerHostnames: async () => new Set(),
    });

    const sourceIdentityFingerprint = computeSourceIdentityFingerprint({ brand: RAZER_QUERY.brand, model: RAZER_QUERY.model });

    const result = await provider.fetchObservations({
      ...RAZER_QUERY,
      knownRetailerUrls: [
        {
          url: ambiguousUrl,
          merchantName: "coolgadgets.com.my",
          productTitle: ambiguousTitle,
          aiOutcome: "SAME_PRODUCT",
          sourceIdentityFingerprint,
        },
      ],
    });

    expect(resolveAmbiguous).not.toHaveBeenCalled();
    expect(result.observations).toHaveLength(1);
    expect(result.observations[0].url).toBe(ambiguousUrl);
  });

  it("U: the same known URL with a CHANGED fetched title (retailer identity changed) does not reuse the cached decision — DeepSeek runs again", async () => {
    const resolveAmbiguous = vi.fn(async () => "SAME_PRODUCT" as const);
    // Still MEDIUM (brand only, no literal "barracuda x") but a DIFFERENT
    // title than what was cached — the candidate identity fingerprint must
    // change, forcing a real DeepSeek call rather than reusing the stale
    // cached decision.
    const changedTitle = "Razer Wireless Gaming Headset - Global Edition (Refurbished)";

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([]),
      fetchCandidatePage: makeFetchCandidatePage({ [ambiguousUrl]: 329 }, { [ambiguousUrl]: changedTitle }),
      matchCandidate: (shopeeTitle, candidateTitle, q, options) => matchRetailCandidate(shopeeTitle, candidateTitle, q, { ...options, resolveAmbiguous }),
      listKnownRetailerHostnames: async () => new Set(),
    });

    const sourceIdentityFingerprint = computeSourceIdentityFingerprint({ brand: RAZER_QUERY.brand, model: RAZER_QUERY.model });

    await provider.fetchObservations({
      ...RAZER_QUERY,
      knownRetailerUrls: [
        {
          // The cached title differs from what the fresh fetch just returned
          // (changedTitle) — the fingerprint comparison must fail, and
          // DeepSeek must be consulted again rather than trusting the stale
          // cached decision.
          url: ambiguousUrl,
          merchantName: "coolgadgets.com.my",
          productTitle: ambiguousTitle,
          aiOutcome: "SAME_PRODUCT",
          sourceIdentityFingerprint,
        },
      ],
    });

    expect(resolveAmbiguous).toHaveBeenCalled();
  });

  it("S: a deterministic HIGH match never consults the product-match cache or DeepSeek at all", async () => {
    const resolveAmbiguous = vi.fn(async () => "SAME_PRODUCT" as const);
    const highConfidenceUrl = "https://machines.com.my/razer-barracuda-x";

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: fakeUrlDiscoveryProvider([]),
      fetchCandidatePage: makeFetchCandidatePage({ [highConfidenceUrl]: 319 }, { [highConfidenceUrl]: "Razer Barracuda X Wireless Gaming Headset" }),
      matchCandidate: (shopeeTitle, candidateTitle, q, options) => matchRetailCandidate(shopeeTitle, candidateTitle, q, { ...options, resolveAmbiguous }),
      listKnownRetailerHostnames: async () => new Set(["machines.com.my"]),
    });

    await provider.fetchObservations({
      ...RAZER_QUERY,
      knownRetailerUrls: [{ url: highConfidenceUrl, merchantName: "machines.com.my" }],
    });

    expect(resolveAmbiguous).not.toHaveBeenCalled();
  });
});
