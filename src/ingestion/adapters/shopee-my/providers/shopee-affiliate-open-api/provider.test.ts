import { afterEach, describe, expect, it, vi } from "vitest";

import { validateListing } from "../../../../validation";
import { mapShopeeItemToListing } from "../../normalize";
import type { AffiliateSigningStrategy } from "./auth";
import { createUnverifiedSigningStrategy } from "./auth";
import {
  SYNTHETIC_PRODUCT_LOOKUP_RESPONSE,
  SYNTHETIC_PRODUCT_LOOKUP_RESPONSE_NOT_FOUND,
} from "./fixtures/product-lookup.synthetic";
import { SYNTHETIC_PRODUCT_OFFER_QUERY_RESPONSE } from "./fixtures/product-offer-query.synthetic";
import { ShopeeAffiliateOpenApiError, ShopeeAffiliateOpenApiProvider, createShopeeAffiliateOpenApiProviderFromEnv } from "./provider";

const CONFIG = { endpoint: "https://example.invalid/graphql", appId: "test-app-id", secret: "test-secret" };

/** Test-only, clearly fake — never claims to be Shopee's real signing algorithm. */
const fakeSigningStrategy: AffiliateSigningStrategy = {
  sign: () => ({ "x-test-signed": "1" }),
};

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ShopeeAffiliateOpenApiProvider — construction touches no network", () => {
  it("constructing the provider never calls fetch", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    new ShopeeAffiliateOpenApiProvider({ config: CONFIG, signingStrategy: fakeSigningStrategy });

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("ShopeeAffiliateOpenApiProvider — unverified signing refuses every real request", () => {
  it("discoverProducts throws before ever calling fetch when signing is unverified", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const provider = new ShopeeAffiliateOpenApiProvider({ config: CONFIG, signingStrategy: createUnverifiedSigningStrategy() });

    await expect(provider.discoverProducts({})).rejects.toThrow(/not implemented/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("fetchProduct throws before ever calling fetch when signing is unverified", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const provider = new ShopeeAffiliateOpenApiProvider({ config: CONFIG, signingStrategy: createUnverifiedSigningStrategy() });

    await expect(provider.fetchProduct({ itemId: "1", shopId: "2" })).rejects.toThrow(/not implemented/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("ShopeeAffiliateOpenApiProvider — discoverProducts", () => {
  it("maps a successful offer-query response to ShopeeProductRef[]", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, SYNTHETIC_PRODUCT_OFFER_QUERY_RESPONSE)));

    const provider = new ShopeeAffiliateOpenApiProvider({ config: CONFIG, signingStrategy: fakeSigningStrategy });
    const refs = await provider.discoverProducts({ keyword: "earbuds" });

    expect(refs).toEqual([
      { itemId: "998877", shopId: "112233" },
      { itemId: "998878", shopId: "112233" },
    ]);
  });

  it("throws a ShopeeAffiliateOpenApiError carrying the classified failure on a transport error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(500, {})));

    const provider = new ShopeeAffiliateOpenApiProvider({ config: CONFIG, signingStrategy: fakeSigningStrategy });

    await expect(provider.discoverProducts({})).rejects.toThrow(ShopeeAffiliateOpenApiError);
    try {
      await provider.discoverProducts({});
      throw new Error("expected discoverProducts to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ShopeeAffiliateOpenApiError);
      if (error instanceof ShopeeAffiliateOpenApiError) {
        expect(error.detail.kind).toBe("http_error");
      }
    }
  });
});

describe("ShopeeAffiliateOpenApiProvider — fetchProduct", () => {
  it("returns a mapped ShopeeCatalogItem when found", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, SYNTHETIC_PRODUCT_LOOKUP_RESPONSE)));

    const provider = new ShopeeAffiliateOpenApiProvider({ config: CONFIG, signingStrategy: fakeSigningStrategy });
    const item = await provider.fetchProduct({ itemId: "998877", shopId: "112233" });

    expect(item).not.toBeNull();
    expect(item?.itemId).toBe("998877");
    expect(item?.title).toBe("Synthetic Wireless Earbuds");
  });

  it("returns null (not an error) when Shopee reports no such product", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, SYNTHETIC_PRODUCT_LOOKUP_RESPONSE_NOT_FOUND)));

    const provider = new ShopeeAffiliateOpenApiProvider({ config: CONFIG, signingStrategy: fakeSigningStrategy });
    const item = await provider.fetchProduct({ itemId: "nonexistent", shopId: "112233" });

    expect(item).toBeNull();
  });
});

describe("ShopeeAffiliateOpenApiProvider — fetchProducts", () => {
  it("looks up each ref and skips any that come back not-found", async () => {
    let callCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        callCount += 1;
        return jsonResponse(200, callCount === 1 ? SYNTHETIC_PRODUCT_LOOKUP_RESPONSE : SYNTHETIC_PRODUCT_LOOKUP_RESPONSE_NOT_FOUND);
      })
    );

    const provider = new ShopeeAffiliateOpenApiProvider({ config: CONFIG, signingStrategy: fakeSigningStrategy });
    const items = await provider.fetchProducts([
      { itemId: "998877", shopId: "112233" },
      { itemId: "nonexistent", shopId: "112233" },
    ]);

    expect(items).toHaveLength(1);
    expect(items[0].itemId).toBe("998877");
  });

  it("fails fast: the first failing ref aborts the whole batch", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(500, {})));

    const provider = new ShopeeAffiliateOpenApiProvider({ config: CONFIG, signingStrategy: fakeSigningStrategy });

    await expect(
      provider.fetchProducts([
        { itemId: "1", shopId: "2" },
        { itemId: "3", shopId: "4" },
      ])
    ).rejects.toThrow(ShopeeAffiliateOpenApiError);
  });
});

describe("ShopeeAffiliateOpenApiProvider — end-to-end into the EXISTING normalizer", () => {
  it("a fetched item still passes through mapShopeeItemToListing()/validateListing() unchanged", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, SYNTHETIC_PRODUCT_LOOKUP_RESPONSE)));

    const provider = new ShopeeAffiliateOpenApiProvider({ config: CONFIG, signingStrategy: fakeSigningStrategy });
    const item = await provider.fetchProduct({ itemId: "998877", shopId: "112233" });

    expect(item).not.toBeNull();
    if (item) {
      const listing = mapShopeeItemToListing(item);
      expect(validateListing(listing).ok).toBe(true);
    }
  });
});

describe("createShopeeAffiliateOpenApiProviderFromEnv — configuration gate", () => {
  it("throws when configuration is missing, never constructing a provider", () => {
    expect(() => createShopeeAffiliateOpenApiProviderFromEnv({})).toThrow(/not configured/i);
  });

  it("constructs successfully once fully configured, but still refuses a real request (unverified signing)", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const provider = createShopeeAffiliateOpenApiProviderFromEnv({
      SHOPEE_AFFILIATE_API_ENDPOINT: CONFIG.endpoint,
      SHOPEE_AFFILIATE_APP_ID: CONFIG.appId,
      SHOPEE_AFFILIATE_SECRET: CONFIG.secret,
    });

    expect(provider.providerName).toBe("shopee-affiliate-open-api");
    await expect(provider.discoverProducts({})).rejects.toThrow(/not implemented/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("never leaks the secret in its thrown configuration error", () => {
    try {
      createShopeeAffiliateOpenApiProviderFromEnv({ SHOPEE_AFFILIATE_SECRET: "leak-check-secret" });
      throw new Error("expected to throw");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).not.toContain("leak-check-secret");
    }
  });
});
