import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createShopeeMyAdapter,
  createShopeeMyAdapterFromEnv,
  SHOPEE_MY_SOURCE_SLUG,
} from "./adapter";
import type { ShopeeCatalogItem, ShopeeCatalogProvider, ShopeeProductRef } from "./types";

const ORIGINAL_SHOPEE_MY_PROVIDER = process.env.SHOPEE_MY_PROVIDER;

afterEach(() => {
  vi.stubEnv("SHOPEE_MY_PROVIDER", ORIGINAL_SHOPEE_MY_PROVIDER);
  vi.unstubAllGlobals();
});

const SAMPLE_REF: ShopeeProductRef = { itemId: "1", shopId: "2" };

const SAMPLE_ITEM: ShopeeCatalogItem = {
  itemId: "1",
  shopId: "2",
  title: "Sample Item",
  shopName: "Sample Shop",
  currentPrice: 19.9,
};

function createMockProvider(overrides: Partial<ShopeeCatalogProvider> = {}): ShopeeCatalogProvider {
  return {
    providerName: "mock",
    discoverProducts: vi.fn(async () => [SAMPLE_REF]),
    fetchProducts: vi.fn(async () => [SAMPLE_ITEM]),
    fetchProduct: vi.fn(async () => SAMPLE_ITEM),
    ...overrides,
  };
}

describe("createShopeeMyAdapter", () => {
  it("exposes the shopee-my source slug", () => {
    expect(createShopeeMyAdapter(createMockProvider()).sourceSlug).toBe(SHOPEE_MY_SOURCE_SLUG);
    expect(SHOPEE_MY_SOURCE_SLUG).toBe("shopee-my");
  });

  it("load() discovers refs then fetches products for exactly those refs — nothing else", async () => {
    const provider = createMockProvider();
    const adapter = createShopeeMyAdapter(provider, { keyword: "earbuds" });

    const items = await adapter.load();

    expect(provider.discoverProducts).toHaveBeenCalledWith({ keyword: "earbuds" });
    expect(provider.fetchProducts).toHaveBeenCalledWith([SAMPLE_REF]);
    expect(items).toEqual([SAMPLE_ITEM]);
  });

  it("normalize() maps a well-formed raw item to a NormalizedListing", () => {
    const adapter = createShopeeMyAdapter(createMockProvider());

    const listing = adapter.normalize(SAMPLE_ITEM);

    expect(listing).toMatchObject({
      marketplaceSlug: "shopee",
      externalProductId: "1",
      externalMerchantId: "2",
      title: "Sample Item",
    });
  });

  it("normalize() throws a clear error for a raw item missing required fields, instead of producing a garbage listing", () => {
    const adapter = createShopeeMyAdapter(createMockProvider());

    expect(() => adapter.normalize({ itemId: "1" })).toThrow(/missing/i);
    expect(() => adapter.normalize(null)).toThrow();
    expect(() => adapter.normalize("not an object")).toThrow();
  });

  it("never touches the network — a mock provider is a pure in-memory stand-in, and global fetch is never called", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("adapter must never call fetch() directly");
    });

    vi.stubGlobal("fetch", fetchSpy);

    const adapter = createShopeeMyAdapter(createMockProvider());

    await adapter.load();
    adapter.normalize(SAMPLE_ITEM);

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("createShopeeMyAdapterFromEnv", () => {
  it("refuses to run when SHOPEE_MY_PROVIDER is unset — provider/config missing behavior", () => {
    vi.stubEnv("SHOPEE_MY_PROVIDER", undefined);

    expect(() => createShopeeMyAdapterFromEnv()).toThrow(/not configured/i);
  });

  it("the thrown message names only the missing variable, never a secret value", () => {
    vi.stubEnv("SHOPEE_MY_PROVIDER", undefined);

    expect(() => createShopeeMyAdapterFromEnv()).toThrow(/SHOPEE_MY_PROVIDER/);
  });

  it("still refuses (no provider implementation exists yet) even once SHOPEE_MY_PROVIDER is set", () => {
    vi.stubEnv("SHOPEE_MY_PROVIDER", "official-api");

    expect(() => createShopeeMyAdapterFromEnv()).toThrow();
  });

  it("never calls the network even while refusing to run", () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("must never call fetch() directly");
    });

    vi.stubGlobal("fetch", fetchSpy);
    vi.stubEnv("SHOPEE_MY_PROVIDER", undefined);

    expect(() => createShopeeMyAdapterFromEnv()).toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
