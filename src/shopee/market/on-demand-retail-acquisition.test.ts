import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import type { RobotsResult } from "@/ingestion/adapters/web-crawl/discovery/robots";
import type { SitemapWalkResult } from "@/ingestion/adapters/web-crawl/discovery/sitemap";

import {
  createOnDemandRetailAcquisitionProvider,
  MAX_CANDIDATE_PAGES_PER_RETAILER,
  MAX_RETAILERS_CHECKED,
  MAX_TOTAL_CANDIDATE_PAGES,
  STOP_AFTER_RETAILER_COUNT,
  type KnownProductPage,
  type RetailerSourceRow,
} from "./on-demand-retail-acquisition";
import type { FetchRetailProductParams, FetchRetailProductResult } from "./retail-fetch";
import type { RetailAcquisitionQuery } from "./retail-types";

const QUERY: RetailAcquisitionQuery = { brand: "reaim", model: "air compressor engin 30l 1500w", searchName: "reaim air compressor engin 30l 1500w" };

function source(n: number): RetailerSourceRow {
  return { dataSourceId: `ds-${n}`, merchantName: `Retailer ${n}`, rootUrl: `https://retailer${n}.my`, hostname: `retailer${n}.my` };
}

function okResult(source: RetailerSourceRow, url: string, price: number): FetchRetailProductResult {
  return {
    ok: true,
    candidate: {
      merchant: source.merchantName,
      title: "REAIM Air Compressor Engin 30L 1500W",
      url,
      currentPrice: price,
      currency: "MYR",
      availability: "in_stock",
      capturedAt: "2026-01-01T00:00:00.000Z",
      pageConfirmation: "confirmed_product",
    },
  };
}

describe("createOnDemandRetailAcquisitionProvider — bounds", () => {
  it("never checks more than MAX_RETAILERS_CHECKED sources even when more are active", async () => {
    const sources = Array.from({ length: MAX_RETAILERS_CHECKED + 5 }, (_, i) => source(i));
    const listActiveRetailerSources = vi.fn(async () => sources);
    const listKnownProductPages = vi.fn(async (): Promise<KnownProductPage[]> => []);
    const fetchRobotsFn = vi.fn(async (): Promise<RobotsResult> => ({ status: "unreachable" }));
    const walkSitemapsFn = vi.fn(async (): Promise<SitemapWalkResult> => ({ sitemapFiles: [], leafHrefs: [], blockedByRobots: 0, issues: [] }));
    const fetchProductFn = vi.fn(async (): Promise<FetchRetailProductResult> => ({ ok: false, reason: "fetch_failed" }));

    const provider = createOnDemandRetailAcquisitionProvider({
      listActiveRetailerSources,
      listKnownProductPages,
      fetchRobotsFn,
      walkSitemapsFn,
      fetchProductFn,
    });

    await provider.acquireCandidates(QUERY);

    // The provider itself bounds to MAX_RETAILERS_CHECKED sources via .slice() —
    // listKnownProductPages is called at most once per considered source.
    expect(listKnownProductPages.mock.calls.length).toBeLessThanOrEqual(MAX_RETAILERS_CHECKED);
  });

  it("fetches at most MAX_CANDIDATE_PAGES_PER_RETAILER pages for one retailer with many known URLs", async () => {
    const oneSource = [source(1)];
    const manyKnownPages: KnownProductPage[] = Array.from({ length: 20 }, (_, i) => ({
      url: `https://retailer1.my/product/reaim-air-compressor-30l-${i}`,
    }));

    const fetchProductFn = vi.fn(async (params: FetchRetailProductParams): Promise<FetchRetailProductResult> => okResult(oneSource[0], params.url, 399));

    const provider = createOnDemandRetailAcquisitionProvider({
      listActiveRetailerSources: async () => oneSource,
      listKnownProductPages: async () => manyKnownPages,
      fetchProductFn,
    });

    const result = await provider.acquireCandidates(QUERY);

    expect(fetchProductFn.mock.calls.length).toBeLessThanOrEqual(MAX_CANDIDATE_PAGES_PER_RETAILER);
    expect(result.candidates.length).toBeLessThanOrEqual(MAX_CANDIDATE_PAGES_PER_RETAILER);
  });

  it("never fetches more than MAX_TOTAL_CANDIDATE_PAGES pages across every retailer combined", async () => {
    const manySources = Array.from({ length: MAX_RETAILERS_CHECKED }, (_, i) => source(i));
    const fetchProductFn = vi.fn(async (params: FetchRetailProductParams): Promise<FetchRetailProductResult> => {
      const matched = manySources.find((s) => params.hostname === s.hostname)!;

      return okResult(matched, params.url, 300 + Math.random());
    });

    const provider = createOnDemandRetailAcquisitionProvider({
      listActiveRetailerSources: async () => manySources,
      listKnownProductPages: async (dataSourceId: string) => [
        { url: `https://${manySources.find((s) => s.dataSourceId === dataSourceId)!.hostname}/product/reaim-30l-1` },
        { url: `https://${manySources.find((s) => s.dataSourceId === dataSourceId)!.hostname}/product/reaim-30l-2` },
        { url: `https://${manySources.find((s) => s.dataSourceId === dataSourceId)!.hostname}/product/reaim-30l-3` },
      ],
      fetchProductFn,
    });

    await provider.acquireCandidates(QUERY);

    expect(fetchProductFn.mock.calls.length).toBeLessThanOrEqual(MAX_TOTAL_CANDIDATE_PAGES);
  });

  it("stops checking further retailers once STOP_AFTER_RETAILER_COUNT retailers have each contributed a candidate", async () => {
    const manySources = Array.from({ length: MAX_RETAILERS_CHECKED }, (_, i) => source(i));
    const listKnownProductPages = vi.fn(async (dataSourceId: string): Promise<KnownProductPage[]> => {
      const s = manySources.find((entry) => entry.dataSourceId === dataSourceId)!;

      return [{ url: `https://${s.hostname}/product/reaim-30l` }];
    });
    const fetchProductFn = vi.fn(async (params: FetchRetailProductParams): Promise<FetchRetailProductResult> => {
      const matched = manySources.find((s) => params.hostname === s.hostname)!;

      return okResult(matched, params.url, 399);
    });

    const provider = createOnDemandRetailAcquisitionProvider({
      listActiveRetailerSources: async () => manySources,
      listKnownProductPages,
      fetchProductFn,
    });

    const result = await provider.acquireCandidates(QUERY);

    // Exactly STOP_AFTER_RETAILER_COUNT retailers should have been queried for known pages at all —
    // every one of them succeeds immediately here, so the loop stops right after that count.
    expect(listKnownProductPages.mock.calls.length).toBe(STOP_AFTER_RETAILER_COUNT);
    expect(result.candidates.length).toBe(STOP_AFTER_RETAILER_COUNT);
  });

  it("returns no candidates and never queries anything when brand/model/searchName yield no usable tokens", async () => {
    const listActiveRetailerSources = vi.fn(async () => [source(1)]);

    const provider = createOnDemandRetailAcquisitionProvider({ listActiveRetailerSources });

    const result = await provider.acquireCandidates({ brand: null, model: null, searchName: "" });

    expect(result.candidates).toEqual([]);
    expect(listActiveRetailerSources).not.toHaveBeenCalled();
  });

  it("falls back to sitemap discovery only when no known product pages matched, and filters leaf hrefs by relevance", async () => {
    const oneSource = [source(1)];
    const fetchRobotsFn = vi.fn(async (): Promise<RobotsResult> => ({ status: "allowed_all", sitemaps: [] }));
    const walkSitemapsFn = vi.fn(async (): Promise<SitemapWalkResult> => ({
      sitemapFiles: [],
      leafHrefs: [
        { href: "https://retailer1.my/product/reaim-air-compressor-30l", discoveredFrom: "https://retailer1.my/sitemap.xml" },
        { href: "https://retailer1.my/product/completely-unrelated-toaster", discoveredFrom: "https://retailer1.my/sitemap.xml" },
      ],
      blockedByRobots: 0,
      issues: [],
    }));
    const fetchProductFn = vi.fn(async (params: FetchRetailProductParams): Promise<FetchRetailProductResult> => okResult(oneSource[0], params.url, 399));

    const provider = createOnDemandRetailAcquisitionProvider({
      listActiveRetailerSources: async () => oneSource,
      listKnownProductPages: async () => [],
      fetchRobotsFn,
      walkSitemapsFn,
      fetchProductFn,
    });

    const result = await provider.acquireCandidates(QUERY);

    expect(fetchRobotsFn).toHaveBeenCalled();
    expect(walkSitemapsFn).toHaveBeenCalled();
    expect(fetchProductFn).toHaveBeenCalledTimes(1);
    expect(fetchProductFn.mock.calls[0][0].url).toContain("reaim-air-compressor-30l");
    expect(result.candidates).toHaveLength(1);
  });
});
