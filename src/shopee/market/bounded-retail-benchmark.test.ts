/**
 * The optional-evidence budgeted benchmark provider. Every external dependency
 * (existing-data reads, Tavily, page fetch, product match) is an injected fake
 * and global fetch is stubbed to throw — no real Tavily, DeepSeek, retailer or
 * Supabase request can happen.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import type { FetchBudget } from "@/ingestion/adapters/web-crawl/discovery/fetch";

import { createBoundedMalaysiaRetailBenchmarkProvider, MARKET_REQUEST_COSTS, MIN_USEFUL_MARKET_BUDGET } from "./bounded-retail-benchmark";
import type { MarketPriceQuery } from "./types";

const QUERY: MarketPriceQuery = { brand: "razer", model: "Barracuda X Wireless Gaming Headset", shopeeTitle: "Razer Barracuda X Wireless Gaming Headset" };

const HIGH_TITLE = "Razer Barracuda X Wireless Gaming Headset"; // deterministic HIGH -> a match costs 0
const MEDIUM_TITLE = "Razer Barracuda X"; // ambiguous -> may reach DeepSeek -> costs 3

function candidate(n: number) {
  return { title: `Razer Barracuda X ${n}`, url: `https://shop${n}.example.my/p/${n}`, domain: `shop${n}.example.my`, discoveredAt: "2026-01-01T00:00:00.000Z" };
}

/** A fake page fetch that spends `hops` units of the FetchBudget it is handed, like the real safeFetchText does per HTTP hop. */
function pageFetch(hops: number, title = HIGH_TITLE) {
  return vi.fn(async (params: { url: string; maxRedirects: number; budget: FetchBudget }) => {
    for (let i = 0; i < hops; i += 1) {
      if (params.budget.remaining <= 0) {
        return { ok: false as const, reason: "fetch_failed" as const };
      }

      params.budget.remaining -= 1;
    }

    return {
      ok: true as const,
      candidate: { merchant: "Shop", title, url: params.url, currentPrice: 300, currency: "MYR", availability: "in_stock" as const, capturedAt: "2026-01-01T00:00:00.000Z", pageConfirmation: "confirmed_product" as const },
    };
  });
}

function makeInner(overrides: Record<string, unknown> = {}) {
  return {
    fetchCached: vi.fn(async () => ({ observations: [] })),
    urlDiscoveryProvider: { providerName: "fake-tavily", discoverCandidateUrls: vi.fn(async () => ({ candidates: Array.from({ length: 10 }, (_, i) => candidate(i + 1)) })) },
    fetchCandidatePage: pageFetch(1),
    matchCandidate: vi.fn(async () => ({ accepted: false, identityConfidence: "LOW" as const, aiOutcome: "NOT_USED" as const, reason: "x" })),
    listKnownRetailerHostnames: vi.fn(async () => new Set<string>()),
    ...overrides,
  };
}

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchSpy = vi.fn(() => {
    throw new Error("real network call attempted in test");
  });
  vi.stubGlobal("fetch", fetchSpy);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("createBoundedMalaysiaRetailBenchmarkProvider", () => {
  it("MIN_USEFUL_MARKET_BUDGET is one useful pass: existing-data read + hostnames + one search + one page at worst-case hops", () => {
    expect(MIN_USEFUL_MARKET_BUDGET).toBe(
      MARKET_REQUEST_COSTS.existingDataRead + MARKET_REQUEST_COSTS.knownRetailerHostnames + MARKET_REQUEST_COSTS.tavilySearch + MARKET_REQUEST_COSTS.candidatePageMaxHops
    );
  });

  it("with a zero allowance it makes ZERO external calls of any kind and reports the evidence as capped", async () => {
    const inner = makeInner();
    const { provider, state } = createBoundedMalaysiaRetailBenchmarkProvider(0, inner);

    const result = await provider.fetchObservations(QUERY);

    expect(result.observations).toEqual([]);
    expect(inner.fetchCached).not.toHaveBeenCalled();
    expect(inner.listKnownRetailerHostnames).not.toHaveBeenCalled();
    expect(inner.urlDiscoveryProvider.discoverCandidateUrls).not.toHaveBeenCalled();
    expect(inner.fetchCandidatePage).not.toHaveBeenCalled();
    expect(inner.matchCandidate).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(state).toMatchObject({ used: 0, evidenceCapped: true, overrun: false });
  });

  it("never spends more than its allowance even with 10 candidates on offer, and reports the evidence as capped (NOT overrun)", async () => {
    const inner = makeInner();
    const { provider, state } = createBoundedMalaysiaRetailBenchmarkProvider(9, inner);

    await provider.fetchObservations(QUERY);

    expect(state.used).toBeLessThanOrEqual(9);
    expect(state.overrun).toBe(false);
    expect(state.evidenceCapped).toBe(true);
    // 9 = read 3 (existing data 2 + stored observations 1) + hostnames 1 + search 2 + 3 single-hop pages; the 4th..10th candidates were never fetched.
    expect(inner.fetchCandidatePage.mock.calls.length).toBe(3);
    expect(inner.urlDiscoveryProvider.discoverCandidateUrls.mock.calls.length).toBe(1);
  });

  it("charges a page fetch by the HTTP hops it ACTUALLY made (1 normally, 2 with a redirect), never a flat worst case", async () => {
    const single = makeInner({ fetchCandidatePage: pageFetch(1) });
    const redirected = makeInner({ fetchCandidatePage: pageFetch(2) });

    const a = createBoundedMalaysiaRetailBenchmarkProvider(1000, single);
    const b = createBoundedMalaysiaRetailBenchmarkProvider(1000, redirected);

    await a.provider.fetchObservations(QUERY);
    await b.provider.fetchObservations(QUERY);

    const fixed = MARKET_REQUEST_COSTS.existingDataRead + MARKET_REQUEST_COSTS.knownRetailerHostnames + 2 * MARKET_REQUEST_COSTS.tavilySearch;
    const pagesA = single.fetchCandidatePage.mock.calls.length;
    const pagesB = redirected.fetchCandidatePage.mock.calls.length;

    expect(a.state.used - fixed).toBe(pagesA * 1);
    expect(b.state.used - fixed).toBe(pagesB * 2);
  });

  it("a deterministic (HIGH or LOW) product match is free; only an AMBIGUOUS title is charged the DeepSeek worst case", async () => {
    const free = makeInner({ fetchCandidatePage: pageFetch(1, HIGH_TITLE) });
    const ambiguous = makeInner({ fetchCandidatePage: pageFetch(1, MEDIUM_TITLE) });

    const f = createBoundedMalaysiaRetailBenchmarkProvider(1000, free);
    const m = createBoundedMalaysiaRetailBenchmarkProvider(1000, ambiguous);

    await f.provider.fetchObservations(QUERY);
    await m.provider.fetchObservations(QUERY);

    const fixed = MARKET_REQUEST_COSTS.existingDataRead + MARKET_REQUEST_COSTS.knownRetailerHostnames + 2 * MARKET_REQUEST_COSTS.tavilySearch;

    expect(f.state.used - fixed).toBe(free.fetchCandidatePage.mock.calls.length);
    expect(m.state.used - fixed).toBe(ambiguous.fetchCandidatePage.mock.calls.length + ambiguous.matchCandidate.mock.calls.length * MARKET_REQUEST_COSTS.ambiguousCandidateMatch);
    expect(ambiguous.matchCandidate).toHaveBeenCalled();
  });

  it("an ambiguous match that does not fit the allowance is skipped (never partially run), and the evidence is capped", async () => {
    const inner = makeInner({ fetchCandidatePage: pageFetch(1, MEDIUM_TITLE) });
    // read 2 + hostnames 1 + search 2 + one page 1 = 6, leaving 1 < 3 for a match.
    const { provider, state } = createBoundedMalaysiaRetailBenchmarkProvider(7, inner);

    await provider.fetchObservations(QUERY);

    expect(inner.matchCandidate).not.toHaveBeenCalled();
    expect(state.evidenceCapped).toBe(true);
    expect(state.used).toBeLessThanOrEqual(7);
    expect(state.overrun).toBe(false);
  });

  it("retailer-native sitemap acquisition is OFF, and candidate pages follow at most 1 redirect", async () => {
    const inner = makeInner();
    const { provider } = createBoundedMalaysiaRetailBenchmarkProvider(1000, inner);

    await provider.fetchObservations(QUERY);

    expect(inner.fetchCandidatePage).toHaveBeenCalled();
    for (const [params] of inner.fetchCandidatePage.mock.calls) {
      expect(params.maxRedirects).toBeLessThanOrEqual(1);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("stops early without any external call when the existing data already gives enough credible evidence", async () => {
    const credible = (n: number) => ({
      merchantName: `R${n}`,
      productTitle: "t",
      price: 300,
      url: `https://r${n}.example.my/x`,
      availability: "in_stock" as const,
      sourceType: "AUTHORIZED_RETAILER" as const,
      observedAt: "2026-01-01T00:00:00.000Z",
      identityConfidence: "HIGH" as const,
    });
    const inner = makeInner({ fetchCached: vi.fn(async () => ({ observations: [credible(1), credible(2), credible(3)] })) });
    const { provider, state } = createBoundedMalaysiaRetailBenchmarkProvider(MIN_USEFUL_MARKET_BUDGET, inner);

    const result = await provider.fetchObservations(QUERY);

    expect(result.observations).toHaveLength(3);
    expect(inner.urlDiscoveryProvider.discoverCandidateUrls).not.toHaveBeenCalled();
    expect(inner.fetchCandidatePage).not.toHaveBeenCalled();
    expect(state.used).toBe(MARKET_REQUEST_COSTS.existingDataRead);
    expect(state.evidenceCapped).toBe(false);
  });
});
