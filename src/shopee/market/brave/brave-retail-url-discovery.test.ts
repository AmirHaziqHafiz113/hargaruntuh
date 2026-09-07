import { describe, expect, it, vi } from "vitest";

import { buildBraveSearchQueries, createBraveRetailUrlDiscoveryProvider, MAX_BRAVE_CANDIDATE_PAGE_FETCHES, MAX_BRAVE_SEARCHES } from "./brave-retail-url-discovery";
import type { BraveSearchResult, SearchBraveWebInput } from "./client";
import type { RetailUrlDiscoveryQuery } from "../retail-url-discovery-types";

const QUERY: RetailUrlDiscoveryQuery = { brand: "razer", model: "barracuda x", searchName: "razer barracuda x" };

function okResult(results: Array<{ title: string; url: string; description?: string }>): BraveSearchResult {
  return { status: "ok", results: results.map((r) => ({ description: null, ...r })), latencyMs: 5 };
}

describe("buildBraveSearchQueries", () => {
  // Test B: at most MAX_BRAVE_SEARCHES (2) queries per product.
  it("B: never generates more than MAX_BRAVE_SEARCHES queries", () => {
    const queries = buildBraveSearchQueries(QUERY);

    expect(queries.length).toBeLessThanOrEqual(MAX_BRAVE_SEARCHES);
    expect(queries.length).toBe(2);
    expect(queries[0]).toContain("Malaysia price");
  });

  it("uses a targeted model-number query as the second query when one is present", () => {
    const queries = buildBraveSearchQueries({ ...QUERY, modelNumber: "RZ04-04430100" });

    expect(queries[1]).toBe('"RZ04-04430100" Malaysia');
  });

  it("returns no queries at all when brand/model/searchName yield nothing usable", () => {
    expect(buildBraveSearchQueries({ brand: null, model: null, searchName: "" })).toEqual([]);
  });
});

describe("createBraveRetailUrlDiscoveryProvider", () => {
  it("sends country=MY and search_lang=en on every search call", async () => {
    const search = vi.fn(async (_input: SearchBraveWebInput): Promise<BraveSearchResult> => okResult([]));
    const provider = createBraveRetailUrlDiscoveryProvider({ search });

    await provider.discoverCandidateUrls(QUERY);

    for (const call of search.mock.calls) {
      const input = call[0];

      expect(input.country).toBe("MY");
      expect(input.searchLang).toBe("en");
    }
  });

  it("never calls search more than MAX_BRAVE_SEARCHES times", async () => {
    const search = vi.fn(async (): Promise<BraveSearchResult> => okResult([]));
    const provider = createBraveRetailUrlDiscoveryProvider({ search });

    await provider.discoverCandidateUrls(QUERY);

    expect(search.mock.calls.length).toBeLessThanOrEqual(MAX_BRAVE_SEARCHES);
  });

  it("excludes blocked marketplace domains and non-commerce content before returning candidates", async () => {
    const search = vi.fn(async (): Promise<BraveSearchResult> =>
      okResult([
        { title: "Razer Barracuda X - Shopee Malaysia", url: "https://shopee.com.my/razer-barracuda-x-i.1.1" },
        { title: "Razer Barracuda X Review", url: "https://techsite.my/blog/razer-barracuda-x-review" },
        { title: "Razer Barracuda X Wireless Gaming Headset", url: "https://machines.com.my/products/razer-barracuda-x" },
      ])
    );
    const provider = createBraveRetailUrlDiscoveryProvider({ search });

    const result = await provider.discoverCandidateUrls(QUERY);

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].url).toBe("https://machines.com.my/products/razer-barracuda-x");
  });

  it("dedupes to at most one candidate per domain, keeping the highest-ranked one", async () => {
    const search = vi.fn(async (): Promise<BraveSearchResult> =>
      okResult([
        { title: "Some other product", url: "https://machines.com.my/products/unrelated-item" },
        { title: "Razer Barracuda X Wireless Gaming Headset - Buy Online", url: "https://machines.com.my/products/razer-barracuda-x" },
      ])
    );
    const provider = createBraveRetailUrlDiscoveryProvider({ search });

    const result = await provider.discoverCandidateUrls(QUERY);
    const machinesResults = result.candidates.filter((c) => c.domain === "machines.com.my");

    expect(machinesResults).toHaveLength(1);
    expect(machinesResults[0].url).toBe("https://machines.com.my/products/razer-barracuda-x");
  });

  it("never returns more than MAX_BRAVE_CANDIDATE_PAGE_FETCHES candidates", async () => {
    const search = vi.fn(async (): Promise<BraveSearchResult> =>
      okResult(
        Array.from({ length: 15 }, (_, i) => ({
          title: `Razer Barracuda X - Retailer ${i}`,
          url: `https://retailer${i}.com.my/product/razer-barracuda-x`,
        }))
      )
    );
    const provider = createBraveRetailUrlDiscoveryProvider({ search });

    const result = await provider.discoverCandidateUrls(QUERY);

    expect(result.candidates.length).toBeLessThanOrEqual(MAX_BRAVE_CANDIDATE_PAGE_FETCHES);
  });

  it("returns candidates with no price field at all — discovery never carries price evidence", async () => {
    const search = vi.fn(async (): Promise<BraveSearchResult> =>
      okResult([{ title: "Razer Barracuda X - RM319", url: "https://machines.com.my/products/razer-barracuda-x", description: "Best price RM319" }])
    );
    const provider = createBraveRetailUrlDiscoveryProvider({ search });

    const result = await provider.discoverCandidateUrls(QUERY);

    expect(result.candidates[0]).toEqual({
      title: "Razer Barracuda X - RM319",
      url: "https://machines.com.my/products/razer-barracuda-x",
      domain: "machines.com.my",
      discoveredAt: expect.any(String),
    });
    expect(Object.keys(result.candidates[0])).not.toContain("price");
    expect(Object.keys(result.candidates[0])).not.toContain("description");
  });

  it("fails open (empty candidates) when Brave is not configured, never throwing", async () => {
    const search = vi.fn(async (): Promise<BraveSearchResult> => ({ status: "not_configured", results: [], latencyMs: 0 }));
    const provider = createBraveRetailUrlDiscoveryProvider({ search });

    const result = await provider.discoverCandidateUrls(QUERY);

    expect(result.candidates).toEqual([]);
  });
});
