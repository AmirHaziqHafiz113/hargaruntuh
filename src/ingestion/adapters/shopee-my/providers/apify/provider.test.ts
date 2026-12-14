import { afterEach, describe, expect, it, vi } from "vitest";

import { createShopeeMyAdapter } from "../../adapter";
import type { FetchLike } from "./client";
import type { ApifyShopeeConfig } from "./configuration";
import { ApifyShopeeProvider } from "./provider";

const CONFIG: ApifyShopeeConfig = {
  apiToken: "TEST-TOKEN-SHOULD-NEVER-APPEAR",
  actorId: "xtracto~shopee-search",
  maxProducts: 10,
  fetchDetail: false,
  keyword: "earbuds",
};

function row(overrides: Record<string, unknown> = {}) {
  return { item_id: 1, shop_id: 2, name: "Good", price: 70, original_price: 100, rating: 4.8, url: "https://shopee.com.my/x-i.2.1", ...overrides };
}

/** Budget guard fakes: ledger readable and empty, reservation/finalize succeed — no Supabase involved. */
const BUDGET_OK = {
  env: {},
  loadUsageRows: async () => ({ status: "ok" as const, value: [] }),
  reserveEvent: async () => 1,
  finalizeEvent: async () => true,
};

function fakeFetch(body: unknown, status = 200) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl: FetchLike = async (url, init) => {
    calls.push({ url, init });

    return new Response(JSON.stringify(body), { status });
  };

  return { impl, calls };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function blockRealNetwork() {
  const spy = vi.fn(() => {
    throw new Error("real network call attempted in test");
  });

  vi.stubGlobal("fetch", spy);

  return spy;
}

describe("ApifyShopeeProvider", () => {
  it("returns only rows that pass mapping and the pre-filter, using an injected fetch (no real network)", async () => {
    const realFetch = blockRealNetwork();
    const { impl, calls } = fakeFetch([
      row(),
      row({ item_id: 3, name: "Small discount", price: 90 }),
      row({ item_id: 4, name: "Low rating", rating: 4.0 }),
      row({ item_id: "bad" }),
      row({ item_id: 5, original_price: undefined }),
    ]);
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    const provider = new ApifyShopeeProvider(CONFIG, { fetchImpl: impl, budget: BUDGET_OK });
    const refs = await provider.discoverProducts({});
    const items = await provider.fetchProducts(refs);

    expect(refs).toEqual([{ itemId: "1", shopId: "2" }]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ itemId: "1", shopName: "Shopee Shop 2" });
    expect("modelId" in items[0]).toBe(false);
    expect(calls).toHaveLength(1);
    expect(realFetch).not.toHaveBeenCalled();
  });

  it("sends the token only in the Authorization header, targets Malaysia, and never logs it", async () => {
    blockRealNetwork();
    const { impl, calls } = fakeFetch([row()]);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await new ApifyShopeeProvider(CONFIG, { fetchImpl: impl, budget: BUDGET_OK }).discoverProducts({});

    expect(calls[0].url).toBe("https://api.apify.com/v2/acts/xtracto~shopee-search/run-sync-get-dataset-items");
    expect(calls[0].url).not.toContain("TEST-TOKEN");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${CONFIG.apiToken}`);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      country: "my",
      mode: "keyword",
      keyword: "earbuds",
      maxProducts: 10,
      fetchDetail: false,
    });
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain("TEST-TOKEN");
  });

  it("caps processed rows at maxProducts even if the actor returns more", async () => {
    blockRealNetwork();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const rows = Array.from({ length: 25 }, (_, i) => row({ item_id: i + 1 }));
    const { impl } = fakeFetch(rows);

    const refs = await new ApifyShopeeProvider({ ...CONFIG, maxProducts: 3 }, { fetchImpl: impl, budget: BUDGET_OK }).discoverProducts({ limit: 50 });

    expect(refs).toHaveLength(3);
  });

  it("de-duplicates repeated rows", async () => {
    blockRealNetwork();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { impl } = fakeFetch([row(), row()]);

    expect(await new ApifyShopeeProvider(CONFIG, { fetchImpl: impl, budget: BUDGET_OK }).discoverProducts({})).toHaveLength(1);
  });

  it("fails clearly, without any request, when no keyword is available", async () => {
    const realFetch = blockRealNetwork();
    const { impl, calls } = fakeFetch([]);

    await expect(new ApifyShopeeProvider({ ...CONFIG, keyword: undefined }, { fetchImpl: impl, budget: BUDGET_OK }).discoverProducts({})).rejects.toThrow(/keyword/);
    expect(calls).toHaveLength(0);
    expect(realFetch).not.toHaveBeenCalled();
  });

  it("surfaces HTTP and malformed-response failures without leaking the token", async () => {
    blockRealNetwork();
    const http = fakeFetch({ error: "nope" }, 401);
    const bad = fakeFetch({ not: "an array" });

    const httpError = await new ApifyShopeeProvider(CONFIG, { fetchImpl: http.impl, budget: BUDGET_OK }).discoverProducts({}).catch((e: Error) => e);
    const badError = await new ApifyShopeeProvider(CONFIG, { fetchImpl: bad.impl, budget: BUDGET_OK }).discoverProducts({}).catch((e: Error) => e);

    expect((httpError as Error).message).toMatch(/http/i);
    expect((badError as Error).message).toMatch(/array/);
    expect(String((httpError as Error).message)).not.toContain("TEST-TOKEN");
  });

  it("a blocked budget makes ZERO Apify network calls from the provider and surfaces a safe structured error", async () => {
    const realFetch = blockRealNetwork();
    const { impl, calls } = fakeFetch([row()]);
    const budget = { ...BUDGET_OK, loadUsageRows: async () => ({ status: "ok" as const, value: [{ status: "ok", event_count: 1, occurred_at: "2026-10-02T00:00:00.000Z", metadata: { estimatedCostUsd: 4.45 } }] }) };

    const error = await new ApifyShopeeProvider(CONFIG, { fetchImpl: impl, budget }).discoverProducts({}).catch((e: Error) => e);

    expect((error as Error).message).toMatch(/apify_monthly_budget_exceeded/);
    expect(calls).toHaveLength(0);
    expect(realFetch).not.toHaveBeenCalled();
  });

  it("makes ONE budget read and ONE Apify call per discovery regardless of how many products come back (never per product)", async () => {
    blockRealNetwork();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const loadUsageRows = vi.fn(BUDGET_OK.loadUsageRows);
    const { impl, calls } = fakeFetch(Array.from({ length: 10 }, (_, i) => row({ item_id: i + 1 })));

    await new ApifyShopeeProvider(CONFIG, { fetchImpl: impl, budget: { ...BUDGET_OK, loadUsageRows } }).discoverProducts({});

    expect(loadUsageRows).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
  });

  it("fetchProduct is a cache lookup only and never calls the network", async () => {
    const realFetch = blockRealNetwork();
    const provider = new ApifyShopeeProvider(CONFIG, { fetchImpl: fakeFetch([]).impl, budget: BUDGET_OK });

    expect(await provider.fetchProduct({ itemId: "1", shopId: "2" })).toBeNull();
    expect(realFetch).not.toHaveBeenCalled();
  });

  it("composes with createShopeeMyAdapter: load() yields items whose normalized listing keeps the default variant", async () => {
    blockRealNetwork();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { impl } = fakeFetch([row()]);
    const adapter = createShopeeMyAdapter(new ApifyShopeeProvider(CONFIG, { fetchImpl: impl, budget: BUDGET_OK }), { keyword: "earbuds" });

    const [raw] = await adapter.load();
    const listing = await adapter.normalize(raw);

    expect(listing).toMatchObject({
      marketplaceSlug: "shopee",
      externalProductId: "1",
      externalMerchantId: "2",
      merchantName: "Shopee Shop 2",
      currentPrice: 70,
      originalPrice: 100,
      currency: "MYR",
    });
    expect(listing.externalVariantId).toBeUndefined();
  });
});
