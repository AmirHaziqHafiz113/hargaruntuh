import { describe, expect, it, vi } from "vitest";

import {
  buildCompactProductPhrase,
  buildTavilySearchQueries,
  createTavilyRetailUrlDiscoveryProvider,
  MAX_TAVILY_CANDIDATE_PAGE_FETCHES,
  MAX_TAVILY_SEARCHES,
} from "./tavily-retail-url-discovery";
import type { SearchTavilyWebInput, TavilySearchResult } from "./client";
import type { RetailUrlDiscoveryQuery } from "../retail-url-discovery-types";

const QUERY: RetailUrlDiscoveryQuery = { brand: "razer", model: "barracuda x", searchName: "razer barracuda x" };

function okResult(results: Array<{ title: string; url: string; content?: string }>): TavilySearchResult {
  return { status: "ok", results: results.map((r) => ({ content: null, ...r })), latencyMs: 5 };
}

describe("buildTavilySearchQueries", () => {
  it("never generates more than MAX_TAVILY_SEARCHES queries", () => {
    const queries = buildTavilySearchQueries(QUERY);

    expect(queries.length).toBeLessThanOrEqual(MAX_TAVILY_SEARCHES);
    expect(queries.length).toBe(2);
  });

  // Test H: the first (and every) query contains the literal word "Malaysia".
  it("H: every generated query contains the literal word 'Malaysia'", () => {
    const queries = buildTavilySearchQueries(QUERY);

    for (const q of queries) {
      expect(q).toContain("Malaysia");
    }
    expect(queries[0]).toBe('"razer barracuda x" Malaysia price');
    expect(queries[1]).toBe('"razer barracuda x" Malaysia buy');
  });

  it("prefers a strong model number as the search term for BOTH queries when present", () => {
    const queries = buildTavilySearchQueries({ ...QUERY, modelNumber: "WH-1000XM5" });

    expect(queries[0]).toBe('"WH-1000XM5" razer Malaysia price');
    expect(queries[1]).toBe('"WH-1000XM5" razer barracuda Malaysia buy');
  });

  it("production case: the exact model code survives (the 4-token phrase cap used to cut it off) with brand + capacity, still two queries", () => {
    const queries = buildTavilySearchQueries({
      brand: "sharp",
      model: "J-Tech Inverter Plasmacluster Air Conditioner 2.0HP",
      modelNumber: "AHXP18YMD",
      searchName: "sharp j-tech inverter plasmacluster air conditioner 2.0hp",
    });

    expect(queries).toEqual(['"AHXP18YMD" sharp 2hp Malaysia price', '"AHXP18YMD" sharp J-Tech Inverter Plasmacluster Malaysia buy']);
    expect(queries.length).toBeLessThanOrEqual(MAX_TAVILY_SEARCHES);
  });

  it("no model code: keeps the existing generic brand + family phrase", () => {
    expect(buildTavilySearchQueries({ brand: "sharp", model: "J-Tech Inverter Plasmacluster Air Conditioner", searchName: "x" })[0]).toBe('"sharp J-Tech Inverter Plasmacluster Air" Malaysia price');
  });

  it("returns no queries at all when brand/model/searchName yield nothing usable", () => {
    expect(buildTavilySearchQueries({ brand: null, model: null, searchName: "" })).toEqual([]);
  });
});

describe("buildCompactProductPhrase — production bug fix (task Part B section 11: 'do not send the giant Shopee SEO title to Tavily')", () => {
  it("filters common origin/marketing noise words out of the model text", () => {
    const phrase = buildCompactProductPhrase({
      brand: "dessini",
      model: "ITALY Auto Ignition Dual Fuel Gas",
      searchName: "dessini italy auto ignition dual fuel gas",
    });

    expect(phrase.toLowerCase()).not.toContain("italy");
    expect(phrase.toLowerCase()).toContain("dessini");
  });

  it("caps the model portion to a short, bounded number of tokens — never the full noisy tail", () => {
    const phrase = buildCompactProductPhrase({
      brand: "dessini",
      model: "Auto Ignition Dual Fuel Gas Cooker Butane Propane LPG Hob Burner",
      searchName: "dessini",
    });

    // brand + at most 4 model tokens.
    expect(phrase.split(/\s+/).length).toBeLessThanOrEqual(5);
  });

  it("falls back to searchName when brand/model are both absent", () => {
    expect(buildCompactProductPhrase({ brand: null, model: null, searchName: "generic product" })).toBe("generic product");
  });

  it("leaves a short, already-compact model untouched (Razer example)", () => {
    expect(buildCompactProductPhrase({ brand: "razer", model: "barracuda x", searchName: "razer barracuda x" })).toBe("razer barracuda x");
  });
});

describe("createTavilyRetailUrlDiscoveryProvider", () => {
  it("runs exactly ONE Tavily search per call, selected by options.queryIndex", async () => {
    const search = vi.fn(async (input: SearchTavilyWebInput): Promise<TavilySearchResult> => okResult([{ title: "T", url: `https://a.my/p?q=${input.query}` }]));
    const provider = createTavilyRetailUrlDiscoveryProvider({ search });

    await provider.discoverCandidateUrls(QUERY, { queryIndex: 1 });
    await provider.discoverCandidateUrls(QUERY, { queryIndex: 2 });

    expect(search).toHaveBeenCalledTimes(2);
    expect((search.mock.calls[0][0] as SearchTavilyWebInput).query).toBe('"razer barracuda x" Malaysia price');
    expect((search.mock.calls[1][0] as SearchTavilyWebInput).query).toBe('"razer barracuda x" Malaysia buy');
  });

  it("defaults to query #1 when no options are supplied", async () => {
    const search = vi.fn(async (_input: SearchTavilyWebInput): Promise<TavilySearchResult> => okResult([]));
    const provider = createTavilyRetailUrlDiscoveryProvider({ search });

    await provider.discoverCandidateUrls(QUERY);

    expect((search.mock.calls[0][0] as SearchTavilyWebInput).query).toBe('"razer barracuda x" Malaysia price');
  });

  it("sends country=malaysia as a soft boost, in addition to the literal Malaysia in the query text", async () => {
    const search = vi.fn(async (_input: SearchTavilyWebInput): Promise<TavilySearchResult> => okResult([]));
    const provider = createTavilyRetailUrlDiscoveryProvider({ search });

    await provider.discoverCandidateUrls(QUERY, { queryIndex: 1 });

    expect((search.mock.calls[0][0] as SearchTavilyWebInput).country).toBe("malaysia");
  });

  it("excludes blocked marketplace domains and non-commerce content before returning candidates", async () => {
    const search = vi.fn(async (): Promise<TavilySearchResult> =>
      okResult([
        { title: "Razer Barracuda X - Shopee Malaysia", url: "https://shopee.com.my/razer-barracuda-x-i.1.1" },
        { title: "Razer Barracuda X Review", url: "https://techsite.my/blog/razer-barracuda-x-review" },
        { title: "Razer Barracuda X Wireless Gaming Headset", url: "https://machines.com.my/products/razer-barracuda-x" },
      ])
    );
    const provider = createTavilyRetailUrlDiscoveryProvider({ search });

    const result = await provider.discoverCandidateUrls(QUERY, { queryIndex: 1 });

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].url).toBe("https://machines.com.my/products/razer-barracuda-x");
  });

  it("dedupes to at most one candidate per domain, keeping the highest-ranked one", async () => {
    const search = vi.fn(async (): Promise<TavilySearchResult> =>
      okResult([
        { title: "Some other product", url: "https://machines.com.my/products/unrelated-item" },
        { title: "Razer Barracuda X Wireless Gaming Headset - Buy Online", url: "https://machines.com.my/products/razer-barracuda-x" },
      ])
    );
    const provider = createTavilyRetailUrlDiscoveryProvider({ search });

    const result = await provider.discoverCandidateUrls(QUERY, { queryIndex: 1 });
    const machinesResults = result.candidates.filter((c) => c.domain === "machines.com.my");

    expect(machinesResults).toHaveLength(1);
    expect(machinesResults[0].url).toBe("https://machines.com.my/products/razer-barracuda-x");
  });

  it("never returns more than MAX_TAVILY_CANDIDATE_PAGE_FETCHES candidates", async () => {
    const search = vi.fn(async (): Promise<TavilySearchResult> =>
      okResult(Array.from({ length: 15 }, (_, i) => ({ title: `Razer Barracuda X - Retailer ${i}`, url: `https://retailer${i}.com.my/product/razer-barracuda-x` })))
    );
    const provider = createTavilyRetailUrlDiscoveryProvider({ search });

    const result = await provider.discoverCandidateUrls(QUERY, { queryIndex: 1 });

    expect(result.candidates.length).toBeLessThanOrEqual(MAX_TAVILY_CANDIDATE_PAGE_FETCHES);
  });

  // Test L (structural half): returned candidates carry no price field at all — discovery never carries price evidence.
  it("returns candidates with no price/content field at all — discovery never carries price evidence", async () => {
    const search = vi.fn(async (): Promise<TavilySearchResult> =>
      okResult([{ title: "Razer Barracuda X - RM319", url: "https://machines.com.my/products/razer-barracuda-x", content: "Best price RM319" }])
    );
    const provider = createTavilyRetailUrlDiscoveryProvider({ search });

    const result = await provider.discoverCandidateUrls(QUERY, { queryIndex: 1 });

    expect(result.candidates[0]).toEqual({
      title: "Razer Barracuda X - RM319",
      url: "https://machines.com.my/products/razer-barracuda-x",
      domain: "machines.com.my",
      discoveredAt: expect.any(String),
    });
    expect(Object.keys(result.candidates[0])).not.toContain("price");
    expect(Object.keys(result.candidates[0])).not.toContain("content");
  });

  it("fails open (empty candidates) when Tavily is not configured, never throwing", async () => {
    const search = vi.fn(async (): Promise<TavilySearchResult> => ({ status: "not_configured", results: [], latencyMs: 0 }));
    const provider = createTavilyRetailUrlDiscoveryProvider({ search });

    const result = await provider.discoverCandidateUrls(QUERY, { queryIndex: 1 });

    expect(result.candidates).toEqual([]);
  });

  it("returns empty candidates and never calls search for queryIndex 2 when brand/model yield no usable query at all", async () => {
    const search = vi.fn(async (): Promise<TavilySearchResult> => okResult([{ title: "T", url: "https://a.my/p" }]));
    const provider = createTavilyRetailUrlDiscoveryProvider({ search });

    const result = await provider.discoverCandidateUrls({ brand: null, model: null, searchName: "" }, { queryIndex: 2 });

    expect(search).not.toHaveBeenCalled();
    expect(result.candidates).toEqual([]);
  });
});
