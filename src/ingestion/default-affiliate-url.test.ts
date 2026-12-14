/**
 * "Ensure affiliate URL if absent" — persistListing's handling of
 * NormalizedListing.defaultAffiliateUrl, and the end-to-end Apify path
 * (provider row -> adapter.normalize -> validateListing -> persistListing).
 * Supabase is mocked; no network.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { createShopeeMyAdapterFromEnv } from "./adapters/shopee-my/adapter";
import { mapApifyRowToShopeeCatalogItem } from "./adapters/shopee-my/providers/apify/mapping";
import { mutableListingUpdateFields, persistListing } from "./repository";
import type { ValidatedListing } from "./types";
import { validateListing } from "./validation";

const CONTEXT = { marketplaceId: "mp-1", merchantId: "merchant-1", categoryId: null };
const GENERATED = "https://s.shopee.com.my/an_redir?origin_link=https%3A%2F%2Fshopee.com.my%2Fx-i.222.111&affiliate_id=1&sub_id=apify-discovery";
const MANUAL = "https://s.shopee.com.my/AbCdEf?utm_content=manual";

function listing(overrides: Partial<ValidatedListing> = {}): ValidatedListing {
  return {
    marketplaceSlug: "shopee",
    externalProductId: "111",
    externalVariantId: "default",
    title: "Sample Earbuds",
    externalMerchantId: "222",
    merchantName: "Shopee Shop 222",
    currentPrice: 70,
    currency: "MYR",
    productUrl: "https://shopee.com.my/x-i.222.111",
    ...overrides,
  };
}

function mockExisting(affiliateUrl: string | null) {
  const captured: { payload?: Record<string, unknown> } = {};

  fromSpy
    .mockReturnValueOnce({
      select: () => ({
        eq: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "l1", product_id: "p1", current_price: 70, affiliate_url: affiliateUrl }, error: null }) }) }) }),
      }),
    })
    .mockReturnValueOnce({
      update: (payload: Record<string, unknown>) => {
        captured.payload = payload;

        return { eq: async () => ({ error: null }) };
      },
    });

  return captured;
}

function mockNewListing() {
  const captured: { payload?: Record<string, unknown> } = {};

  fromSpy
    .mockReturnValueOnce({ select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) })
    .mockReturnValueOnce({ select: () => ({ eq: () => ({ eq: () => ({ limit: async () => ({ data: [{ product_id: "p1" }], error: null }) }) }) }) })
    .mockReturnValueOnce({
      insert: (payload: Record<string, unknown>) => {
        captured.payload = payload;

        return { select: () => ({ single: async () => ({ data: { id: "new-listing" }, error: null }) }) };
      },
    });

  return captured;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("persistListing — defaultAffiliateUrl (ensure-if-absent)", () => {
  it("B: a NEW listing with no affiliate URL of its own gets the generated one stored", async () => {
    const captured = mockNewListing();

    await persistListing(listing({ defaultAffiliateUrl: GENERATED }), CONTEXT);

    expect(captured.payload).toMatchObject({ affiliate_url: GENERATED, product_url: "https://shopee.com.my/x-i.222.111" });
  });

  it("an explicit affiliateUrl on a new listing wins over the default", async () => {
    const captured = mockNewListing();

    await persistListing(listing({ affiliateUrl: MANUAL, defaultAffiliateUrl: GENERATED }), CONTEXT);

    expect(captured.payload?.affiliate_url).toBe(MANUAL);
  });

  it("a new listing with no default and no affiliate URL stays null", async () => {
    const captured = mockNewListing();

    await persistListing(listing(), CONTEXT);

    expect(captured.payload?.affiliate_url).toBeNull();
  });

  it("A: an EXISTING manual/extension affiliate URL is preserved — the update does not write affiliate_url at all", async () => {
    const captured = mockExisting(MANUAL);

    await persistListing(listing({ defaultAffiliateUrl: GENERATED }), CONTEXT);

    expect("affiliate_url" in (captured.payload as Record<string, unknown>)).toBe(false);
  });

  it("B: an existing listing whose affiliate_url is null gets the generated one", async () => {
    const captured = mockExisting(null);

    await persistListing(listing({ defaultAffiliateUrl: GENERATED }), CONTEXT);

    expect(captured.payload?.affiliate_url).toBe(GENERATED);
  });

  it.each(["", "   "])("C: an existing blank affiliate_url (%p) is treated as absent", async (blank) => {
    const captured = mockExisting(blank);

    await persistListing(listing({ defaultAffiliateUrl: GENERATED }), CONTEXT);

    expect(captured.payload?.affiliate_url).toBe(GENERATED);
  });

  it("an explicit incoming affiliateUrl still replaces the stored one (manual/extension re-capture), default ignored", async () => {
    const captured = mockExisting("https://s.shopee.com.my/old");

    await persistListing(listing({ affiliateUrl: MANUAL, defaultAffiliateUrl: GENERATED }), CONTEXT);

    expect(captured.payload?.affiliate_url).toBe(MANUAL);
  });

  it("with no default (e.g. SHOPEE_AFFILIATE_ID missing) an existing null affiliate_url stays untouched — nothing fake is written", async () => {
    const captured = mockExisting(null);

    await persistListing(listing(), CONTEXT);

    expect("affiliate_url" in (captured.payload as Record<string, unknown>)).toBe(false);
  });

  it("mutableListingUpdateFields keeps its previous 3-argument behaviour", () => {
    expect("affiliate_url" in mutableListingUpdateFields(listing({ defaultAffiliateUrl: GENERATED }), "m", "2026-01-01T00:00:00.000Z")).toBe(true);
    expect("affiliate_url" in mutableListingUpdateFields(listing(), "m", "2026-01-01T00:00:00.000Z")).toBe(false);
  });
});

describe("validateListing — defaultAffiliateUrl", () => {
  it("is carried through when a valid http(s) URL and rejected when malformed", () => {
    const ok = validateListing(listing({ defaultAffiliateUrl: GENERATED }));
    const bad = validateListing(listing({ defaultAffiliateUrl: "not a url" }));

    expect(ok.ok && ok.value.defaultAffiliateUrl).toBe(GENERATED);
    expect(bad.ok).toBe(false);
  });
});

const ROW = { item_id: 111, shop_id: 222, name: "Sample Earbuds", price: 70, original_price: 100, url: "https://shopee.com.my/x-i.222.111" };

function apifyListing() {
  const mapped = mapApifyRowToShopeeCatalogItem(ROW);

  if (!mapped.ok) throw new Error("fixture row must map");

  const adapter = createShopeeMyAdapterFromEnv();
  const validation = validateListing(adapter.normalize(mapped.item) as ValidatedListing);

  if (!validation.ok) throw new Error("fixture must validate");

  return validation.value;
}

describe("Apify adapter end to end — affiliate URL", () => {
  beforeEach(() => {
    vi.stubEnv("SHOPEE_MY_PROVIDER", "apify");
    vi.stubEnv("APIFY_API_TOKEN", "test-token-not-real");
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("no network in tests"); }));
  });

  it("with SHOPEE_AFFILIATE_ID set, a new Apify listing is stored with product_url normal and affiliate_url generated (sub_id apify-discovery)", async () => {
    vi.stubEnv("SHOPEE_AFFILIATE_ID", "17999");
    const captured = mockNewListing();

    await persistListing(apifyListing(), CONTEXT);

    const affiliate = new URL(captured.payload?.affiliate_url as string);

    expect(captured.payload?.product_url).toBe("https://shopee.com.my/x-i.222.111");
    expect(affiliate.origin + affiliate.pathname).toBe("https://s.shopee.com.my/an_redir");
    expect(affiliate.searchParams.get("origin_link")).toBe("https://shopee.com.my/x-i.222.111");
    expect(affiliate.searchParams.get("affiliate_id")).toBe("17999");
    expect(affiliate.searchParams.get("sub_id")).toBe("apify-discovery");
  });

  it("an Apify re-observation does NOT replace a richer existing (manual/extension) affiliate URL", async () => {
    vi.stubEnv("SHOPEE_AFFILIATE_ID", "17999");
    const captured = mockExisting(MANUAL);

    await persistListing(apifyListing(), CONTEXT);

    expect("affiliate_url" in (captured.payload as Record<string, unknown>)).toBe(false);
    expect(captured.payload).toMatchObject({ current_price: 70 });
  });

  it("D: with SHOPEE_AFFILIATE_ID missing, ingestion still works and no fake affiliate URL is produced", async () => {
    vi.stubEnv("SHOPEE_AFFILIATE_ID", "");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const captured = mockNewListing();

    const value = apifyListing();

    expect(value.defaultAffiliateUrl).toBeUndefined();

    await persistListing(value, CONTEXT);

    expect(captured.payload?.affiliate_url).toBeNull();
  });

  it("the missing-ID warning names the variable but never prints an id", () => {
    vi.stubEnv("SHOPEE_AFFILIATE_ID", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    createShopeeMyAdapterFromEnv();

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("SHOPEE_AFFILIATE_ID"));
  });

  it("never logs the configured affiliate id", () => {
    vi.stubEnv("SHOPEE_AFFILIATE_ID", "SECRET-ID-424242");
    const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")].map((s) => s.mockImplementation(() => undefined));

    apifyListing();

    expect(JSON.stringify(spies.map((s) => s.mock.calls))).not.toContain("SECRET-ID-424242");
  });
});
