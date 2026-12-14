import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createShopeeMyAdapter,
  createShopeeMyAdapterFromEnv,
  SHOPEE_MY_SOURCE_SLUG,
} from "./adapter";
import type { ShopeeCatalogItem, ShopeeCatalogProvider, ShopeeProductRef } from "./types";

const ORIGINAL_SHOPEE_MY_PROVIDER = process.env.SHOPEE_MY_PROVIDER;
const ORIGINAL_APIFY_API_TOKEN = process.env.APIFY_API_TOKEN;

afterEach(() => {
  vi.stubEnv("SHOPEE_MY_PROVIDER", ORIGINAL_SHOPEE_MY_PROVIDER);
  vi.stubEnv("APIFY_API_TOKEN", ORIGINAL_APIFY_API_TOKEN);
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

describe("createShopeeMyAdapter — afterIngestion wiring", () => {
  it("a bare adapter has no afterIngestion hook (ingestion only, as before)", () => {
    expect(createShopeeMyAdapter(createMockProvider()).afterIngestion).toBeUndefined();
  });

  it("delegates persisted items to the supplied verifier", async () => {
    const verifyPersisted = vi.fn(async () => undefined);
    const adapter = createShopeeMyAdapter(createMockProvider(), {}, { verifyPersisted });
    const persisted = [{ raw: SAMPLE_ITEM, listingId: "l1", created: true, priceChanged: true }];

    await adapter.afterIngestion?.(persisted, { runId: "run-1", sourceId: "source-1", sourceSlug: "shopee-my" });

    expect(verifyPersisted).toHaveBeenCalledWith(persisted, { runId: "run-1", sourceId: "source-1", sourceSlug: "shopee-my" });
  });

  it("the env-built (Apify) adapter always carries the verification hook", () => {
    vi.stubEnv("SHOPEE_MY_PROVIDER", "apify");
    vi.stubEnv("APIFY_API_TOKEN", "test-token-not-real");

    expect(createShopeeMyAdapterFromEnv().afterIngestion).toBeTypeOf("function");
  });
});

describe("createShopeeMyAdapter — Workers Free envelope", () => {
  it("load() arms the ambient request meter and reserves the mandatory work still to come for the items it returned", async () => {
    const { runWithRequestMeter } = await import("@/lib/observability/request-meter");
    const { apifyMandatoryRequestsAfterLoad } = await import("@/shopee/apify-request-plan");
    const adapter = createShopeeMyAdapter(createMockProvider());

    const { meteredFetch } = await import("@/lib/observability/request-meter");

    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));

    await runWithRequestMeter(40, async (meter) => {
      expect(meter.armed).toBe(false);

      await meteredFetch("https://example.test/auth"); // the admin/auth requests that precede the run in a real invocation

      await adapter.load();

      expect(meter.armed).toBe(true);
      expect(meter.mandatoryReserve).toBe(apifyMandatoryRequestsAfterLoad(1));
    });
  });

  it("refuses to run under the envelope with a BLIND meter (the fetch wrapper is not counting) instead of silently failing open", async () => {
    const { runWithRequestMeter, RequestMeterBlindError } = await import("@/lib/observability/request-meter");
    const adapter = createShopeeMyAdapter(createMockProvider());

    await runWithRequestMeter(40, async (meter) => {
      await expect(adapter.load()).rejects.toBeInstanceOf(RequestMeterBlindError);
      expect(meter.armed).toBe(false);
    });
  });

  it("outside a metered scope load() behaves exactly as before (cron and local runs are untouched)", async () => {
    const adapter = createShopeeMyAdapter(createMockProvider());

    await expect(adapter.load()).resolves.toEqual([SAMPLE_ITEM]);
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

  it("refuses an unsupported SHOPEE_MY_PROVIDER value", () => {
    vi.stubEnv("SHOPEE_MY_PROVIDER", "official-api");
    vi.stubEnv("APIFY_API_TOKEN", undefined);

    expect(() => createShopeeMyAdapterFromEnv()).toThrow(/unsupported/i);
  });

  it("refuses when SHOPEE_MY_PROVIDER=apify but APIFY_API_TOKEN is missing, naming only the variable", () => {
    vi.stubEnv("SHOPEE_MY_PROVIDER", "apify");
    vi.stubEnv("APIFY_API_TOKEN", undefined);

    expect(() => createShopeeMyAdapterFromEnv()).toThrow(/APIFY_API_TOKEN/);
  });

  it("builds an adapter without any network call when fully configured", () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("constructing the adapter must not call fetch()");
    });

    vi.stubGlobal("fetch", fetchSpy);
    vi.stubEnv("SHOPEE_MY_PROVIDER", "apify");
    vi.stubEnv("APIFY_API_TOKEN", "test-token-not-real");

    const adapter = createShopeeMyAdapterFromEnv();

    expect(adapter.sourceSlug).toBe(SHOPEE_MY_SOURCE_SLUG);
    expect(fetchSpy).not.toHaveBeenCalled();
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

describe("createShopeeMyAdapter — Smart Discovery hooks", () => {
  const SELECTION = { selectionId: "sel-1", keyword: "air fryer" };
  const discoveryHooks = () => ({ resolve: vi.fn(async () => SELECTION), recordOutcome: vi.fn(async () => true) });

  it("a SCHEDULED run searches the planned keyword", async () => {
    const provider = createMockProvider();
    const discovery = discoveryHooks();
    const adapter = createShopeeMyAdapter(provider, { keyword: "power bank", limit: 1 }, { discovery });

    await adapter.load({ runId: "run-1", trigger: "scheduled" });

    expect(provider.discoverProducts).toHaveBeenCalledWith({ keyword: "air fryer", limit: 1 });
  });

  it("a MANUAL run (no scheduler trigger) never reads the plan and keeps the configured query", async () => {
    const provider = createMockProvider();
    const discovery = discoveryHooks();
    const adapter = createShopeeMyAdapter(provider, { keyword: "power bank", limit: 1 }, { discovery });

    await adapter.load({ runId: "run-1" });
    await adapter.load();

    expect(discovery.resolve).not.toHaveBeenCalled();
    expect(provider.discoverProducts).toHaveBeenNthCalledWith(1, { keyword: "power bank", limit: 1 });
  });

  it("with nothing planned a scheduled run falls back to the configured query", async () => {
    const provider = createMockProvider();
    const adapter = createShopeeMyAdapter(provider, { keyword: "power bank", limit: 1 }, { discovery: { resolve: vi.fn(async () => null), recordOutcome: vi.fn() } });

    await adapter.load({ runId: "run-1", trigger: "scheduled" });

    expect(provider.discoverProducts).toHaveBeenCalledWith({ keyword: "power bank", limit: 1 });
  });

  it("records the outcome against the selection after verification, with the persisted listing ids and the run id", async () => {
    const discovery = discoveryHooks();
    const report = { result: "activated" };
    const adapter = createShopeeMyAdapter(createMockProvider(), {}, { discovery, verifyPersisted: vi.fn(async () => report) });

    await adapter.load({ runId: "run-1", trigger: "scheduled" });
    await adapter.afterIngestion?.([{ raw: SAMPLE_ITEM, listingId: "l1", created: true, priceChanged: true }], { runId: "run-1", sourceId: "s1", sourceSlug: "shopee-my" });

    expect(discovery.recordOutcome).toHaveBeenCalledWith(SELECTION, { persistedListingIds: ["l1"], report, importRunId: "run-1" });
  });

  it("a manual run records no discovery outcome", async () => {
    const discovery = discoveryHooks();
    const adapter = createShopeeMyAdapter(createMockProvider(), {}, { discovery, verifyPersisted: vi.fn(async () => ({})) });

    await adapter.load({ runId: "run-1" });
    await adapter.afterIngestion?.([], { runId: "run-1", sourceId: "s1", sourceSlug: "shopee-my" });

    expect(discovery.recordOutcome).not.toHaveBeenCalled();
  });

  it("reserves ONE extra mandatory request for the outcome write — only when a plan is actually in use", async () => {
    const { runWithRequestMeter, meteredFetch } = await import("@/lib/observability/request-meter");
    const { apifyMandatoryRequestsAfterLoad } = await import("@/shopee/apify-request-plan");

    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));

    const reserveFor = async (hooks: ReturnType<typeof discoveryHooks> | { resolve: () => Promise<null>; recordOutcome: () => Promise<boolean> }) => {
      let reserve = -1;

      await runWithRequestMeter(40, async (meter) => {
        await meteredFetch("https://example.test/auth");
        await createShopeeMyAdapter(createMockProvider(), {}, { discovery: hooks as never }).load({ runId: "r", trigger: "scheduled" });
        reserve = meter.mandatoryReserve;
      });

      return reserve;
    };

    expect(await reserveFor(discoveryHooks())).toBe(apifyMandatoryRequestsAfterLoad(1) + 1);
    expect(await reserveFor({ resolve: async () => null, recordOutcome: async () => true })).toBe(apifyMandatoryRequestsAfterLoad(1));
  });
});
