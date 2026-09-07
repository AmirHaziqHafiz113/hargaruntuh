import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import { computeMarketBenchmark } from "./benchmark";
import type { BraveSearchResult, BraveWebResult } from "./brave/client";
import { createMalaysiaRetailBenchmarkProvider } from "./retail-benchmark-provider";
import { matchRetailCandidate, type RetailMatchDecision } from "./retail-matching";
import type { FetchRetailProductParams, FetchRetailProductResult } from "./retail-fetch";
import type { RetailCandidate } from "./retail-types";
import type { DiscoveredUrlCandidate, RetailUrlDiscoveryProvider } from "./retail-url-discovery-types";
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

const RAZER_QUERY: MarketPriceQuery = { brand: "razer", model: "barracuda x", shopeeTitle: "Razer Barracuda X" };

function discoveredUrl(url: string, title = "Razer Barracuda X Wireless Gaming Headset"): DiscoveredUrlCandidate {
  return { title, url, domain: new URL(url).hostname, discoveredAt: "2026-01-01T00:00:00.000Z" };
}

function fakeUrlDiscoveryProvider(candidates: DiscoveredUrlCandidate[]): RetailUrlDiscoveryProvider {
  return { providerName: "fake-brave", discoverCandidateUrls: async () => ({ candidates }) };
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

describe("createMalaysiaRetailBenchmarkProvider — Brave broad discovery stage", () => {
  // Test E: a search snippet's RM price is NEVER used as evidence — only the fetched/extracted page's own price becomes the observation.
  it("E: a Brave title/snippet mentioning RM999 never becomes the observed price — only the fetched page's real price does", async () => {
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

  // Test J: stops fetching further Brave candidates once 3 credible retailers have been verified.
  it("J: stops fetching further Brave candidates once 3 credible retailers have been verified", async () => {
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

  // Test K: an already-sufficient (>=3 credible) cached benchmark makes zero Brave (and zero sitemap-acquisition) calls.
  it("K: existing cached HIGH benchmark (>=3 credible) triggers zero Brave discovery calls", async () => {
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
      urlDiscoveryProvider: { providerName: "fake-brave", discoverCandidateUrls },
    });

    await provider.fetchObservations(RAZER_QUERY);

    expect(acquireCandidates).not.toHaveBeenCalled();
    expect(discoverCandidateUrls).not.toHaveBeenCalled();
  });

  // Test G: a Brave-discovered but genuinely different product (Razer Kraken X, not Barracuda X) is rejected by the real matcher.
  it("G: a Brave-discovered but unrelated product (Razer Kraken X) is rejected by the real matcher, never entering observations", async () => {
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
  it("O: every accepted Brave-sourced observation carries its exact source URL", async () => {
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

  // Test P + the section-20 production fixture: official Razer MY page + 2 exact-model Malaysian retailers verified;
  // Shopee (blocklist), the review article (non-commerce content), and the unrelated BlackShark (identity mismatch) are all excluded.
  it("P: Razer Barracuda X production-shaped Brave fixture -> benchmark produced from 3 verified, credible pages", async () => {
    const officialUrl = "https://www.razer.com/my-en/gaming-headsets/razer-barracuda-x";
    const retailerAUrl = "https://machines.com.my/products/razer-barracuda-x";
    const retailerBUrl = "https://otherstore.com.my/product/razer-barracuda-x";
    const blackSharkUrl = "https://distinctdomain.com.my/products/razer-blackshark-v2-x";
    const shopeeUrl = "https://shopee.com.my/Razer-Barracuda-X-i.1.1";
    const reviewUrl = "https://techsite.my/blog/razer-barracuda-x-review";

    const rawResults: BraveWebResult[] = [
      { title: "Razer Barracuda X Wireless Gaming Headset | Razer Malaysia", url: officialUrl, description: null },
      { title: "Razer Barracuda X Wireless Gaming Headset - Machines", url: retailerAUrl, description: null },
      { title: "Razer Barracuda X Gaming Headset - Buy Online", url: retailerBUrl, description: null },
      { title: "Razer BlackShark V2 X Gaming Headset", url: blackSharkUrl, description: null },
      { title: "Razer Barracuda X - Shopee Malaysia", url: shopeeUrl, description: null },
      { title: "Razer Barracuda X Review - Is It Worth It?", url: reviewUrl, description: null },
    ];

    const search = vi.fn(async (): Promise<BraveSearchResult> => ({ status: "ok", results: rawResults, latencyMs: 5 }));

    const fetchCandidatePage = vi.fn(
      makeFetchCandidatePage(
        { [officialUrl]: 349, [retailerAUrl]: 319, [retailerBUrl]: 329, [blackSharkUrl]: 199 },
        {
          [officialUrl]: "Razer Barracuda X Wireless Gaming Headset",
          [retailerAUrl]: "Razer Barracuda X Wireless Gaming Headset",
          [retailerBUrl]: "Razer Barracuda X Gaming Headset",
          [blackSharkUrl]: "Razer BlackShark V2 X Gaming Headset",
        }
      )
    );

    const { createBraveRetailUrlDiscoveryProvider } = await import("./brave/brave-retail-url-discovery");

    const provider = createMalaysiaRetailBenchmarkProvider({
      fetchCached: async () => ({ observations: [] }),
      acquisitionProvider: { providerName: "fake", acquireCandidates: async () => ({ candidates: [] }) },
      urlDiscoveryProvider: createBraveRetailUrlDiscoveryProvider({ search }),
      fetchCandidatePage,
      matchCandidate: (shopeeTitle: string, candidateTitle: string, q) => matchRetailCandidate(shopeeTitle, candidateTitle, q, { resolveAmbiguous: async () => "DIFFERENT_PRODUCT" }),
      // machines.com.my and otherstore.com.my are already-onboarded (Retailer
      // Scout) retailers in this fixture — an admin has vetted them, so they
      // are trusted KNOWN_RETAILER evidence, not arbitrary unknown domains.
      listKnownRetailerHostnames: async () => new Set(["machines.com.my", "otherstore.com.my"]),
    });

    const result = await provider.fetchObservations(RAZER_QUERY);

    // Shopee/review were excluded before ever being fetched; BlackShark was fetched (discovery has no identity opinion) but rejected by matching.
    expect(fetchCandidatePage).not.toHaveBeenCalledWith(expect.objectContaining({ url: shopeeUrl }));
    expect(fetchCandidatePage).not.toHaveBeenCalledWith(expect.objectContaining({ url: reviewUrl }));

    const acceptedUrls = result.observations.map((o) => o.url);

    expect(acceptedUrls).toContain(officialUrl);
    expect(acceptedUrls).toContain(retailerAUrl);
    expect(acceptedUrls).toContain(retailerBUrl);
    expect(acceptedUrls).not.toContain(blackSharkUrl);
    expect(acceptedUrls).not.toContain(shopeeUrl);
    expect(acceptedUrls).not.toContain(reviewUrl);

    // The official Razer MY page's RM349 is its CURRENT selling price, never
    // explicitly labelled RRP by this pipeline — it becomes a truthful
    // AUTHORIZED_RETAILER current-price observation, NOT OFFICIAL_MY_RRP.
    const officialObservation = result.observations.find((o) => o.url === officialUrl);
    expect(officialObservation?.sourceType).toBe("AUTHORIZED_RETAILER");

    const benchmark = computeMarketBenchmark(result.observations);

    expect(benchmark.status).toBe("ok");
    // officialRrp MUST remain null — this pipeline never fabricates an RRP
    // claim from a plain current-selling-price page (see domain-credibility.ts).
    expect(benchmark.officialRrp).toBeNull();
    expect(benchmark.medianRetailPrice).not.toBeNull();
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
  it("D: officialRrp stays null even when the Brave title itself claims 'RRP' — snippets are never evidence and the page fetch primitive doesn't yet expose a distinct RRP field", async () => {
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

  // Test F: 1 known retailer + 5 unknown Brave stores -> confidence reflects only the 1 trusted retailer.
  it("F: 1 known retailer plus 5 unknown Brave-discovered stores -> confidence based on the 1 trusted retailer only", async () => {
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

  // Test H: a compelling, price-bearing Brave snippet from an UNKNOWN domain is never evidence, regardless of how convincing it sounds.
  it("H: an unknown domain's Brave snippet claiming a specific price is discarded entirely — never fetched into trusted evidence just because it's plausible", async () => {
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
