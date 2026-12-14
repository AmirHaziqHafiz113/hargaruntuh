import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { mapApifyRowToShopeeCatalogItem } from "./adapters/shopee-my/providers/apify/mapping";
import { mapShopeeItemToListing } from "./adapters/shopee-my/normalize";
import { insertPriceHistory, mutableListingUpdateFields, persistListing, shouldRecordPriceHistorySnapshot } from "./repository";
import type { ValidatedListing } from "./types";
import { validateListing } from "./validation";

const CONTEXT = { marketplaceId: "mp-1", merchantId: "merchant-1", categoryId: null };
const SEEN_AT = "2026-10-07T00:00:00.000Z";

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
    productUrl: "https://shopee.com.my/sample-i.222.111",
    ...overrides,
  };
}

/** Wires fromSpy for: selectListing -> existing row, then listings.update(payload).eq(id). Returns the captured payload. */
function mockExistingListing(currentPrice: number) {
  const captured: { payload?: Record<string, unknown> } = {};

  fromSpy
    .mockReturnValueOnce({
      select: () => ({
        eq: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "listing-1", product_id: "product-1", current_price: currentPrice }, error: null }) }) }) }),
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

beforeEach(() => {
  vi.clearAllMocks();
});

describe("existing-listing update — enrichment preservation", () => {
  it.each([
    ["affiliate_url", { affiliateUrl: "https://s.shopee.com.my/abc" }, "affiliate_url"],
    ["image_url", { imageUrl: "https://img/x.jpg" }, "image_url"],
    ["rating", { rating: 4.9 }, "rating"],
    ["review_count", { reviewCount: 321 }, "review_count"],
    ["stock_status", { stockStatus: "in_stock" }, "stock_status"],
  ] as const)("a thinner observation does NOT write %s (the stored value survives)", async (_label, _stored, column) => {
    const captured = mockExistingListing(70);

    await persistListing(listing(), CONTEXT);

    expect(captured.payload).toBeDefined();
    expect(column in (captured.payload as Record<string, unknown>)).toBe(false);
  });

  it("treats an explicit null like a missing value", () => {
    const fields = mutableListingUpdateFields(
      listing({ affiliateUrl: null as unknown as undefined, rating: null as unknown as undefined }),
      "m",
      SEEN_AT
    );

    expect("affiliate_url" in fields).toBe(false);
    expect("rating" in fields).toBe(false);
  });

  it("supplied new values still replace the old ones", async () => {
    const captured = mockExistingListing(70);

    await persistListing(
      listing({
        affiliateUrl: "https://s.shopee.com.my/new",
        imageUrl: "https://img/new.jpg",
        rating: 4.2,
        reviewCount: 10,
        stockStatus: "out_of_stock",
      }),
      CONTEXT
    );

    expect(captured.payload).toMatchObject({
      affiliate_url: "https://s.shopee.com.my/new",
      image_url: "https://img/new.jpg",
      rating: 4.2,
      review_count: 10,
      stock_status: "out_of_stock",
    });
  });

  it("a legitimate zero rating / zero review count is a present value and is written", () => {
    const fields = mutableListingUpdateFields(listing({ rating: 0, reviewCount: 0 }), "m", SEEN_AT);

    expect(fields).toMatchObject({ rating: 0, review_count: 0 });
  });

  it("current_price always updates and is never preserved", async () => {
    const captured = mockExistingListing(100);

    const result = await persistListing(listing({ currentPrice: 70 }), CONTEXT);

    expect(captured.payload).toMatchObject({ current_price: 70, is_active: true, last_seen_at: expect.any(String), title: "Sample Earbuds", product_url: "https://shopee.com.my/sample-i.222.111" });
    expect(result).toEqual({ listingId: "listing-1", created: false, priceChanged: true });
  });

  it("original_price keeps its existing semantics: present replaces, absent still clears (documented, unchanged)", () => {
    expect(mutableListingUpdateFields(listing({ originalPrice: 120 }), "m", SEEN_AT).original_price).toBe(120);
    expect(mutableListingUpdateFields(listing(), "m", SEEN_AT).original_price).toBeNull();
  });

  it("an unchanged price reports priceChanged=false (no history row forced by the merge change)", async () => {
    mockExistingListing(70);

    expect((await persistListing(listing({ currentPrice: 70 }), CONTEXT)).priceChanged).toBe(false);
  });
});

describe("price_history is unaffected", () => {
  it("a changed current price is flagged for a history row and is inserted with the new price and original price", async () => {
    mockExistingListing(100);

    const result = await persistListing(listing({ currentPrice: 70 }), CONTEXT);

    expect(await shouldRecordPriceHistorySnapshot(result.listingId, result.priceChanged)).toBe(true);

    const insertSpy = vi.fn(async () => ({ error: null }));

    fromSpy.mockReturnValueOnce({ insert: insertSpy });

    await insertPriceHistory(result.listingId, 70, 100);

    expect(insertSpy).toHaveBeenCalledWith({ listing_id: "listing-1", price: 70, original_price: 100 });
  });
});

describe("a partial Apify observation does not erase extension-enriched fields", () => {
  it("Apify row (no affiliate/stock; real rating/image/price) updates price but leaves extension-only columns untouched", async () => {
    const mapped = mapApifyRowToShopeeCatalogItem({
      item_id: 111,
      shop_id: 222,
      name: "Sample Earbuds",
      price: 70,
      original_price: 100,
      url: "https://shopee.com.my/sample-i.222.111",
    });

    expect(mapped.ok).toBe(true);

    if (!mapped.ok) return;

    const validation = validateListing(mapShopeeItemToListing(mapped.item));

    expect(validation.ok).toBe(true);

    if (!validation.ok) return;

    const captured = mockExistingListing(90);

    await persistListing(validation.value, CONTEXT);

    const payload = captured.payload as Record<string, unknown>;

    // Written: the observation.
    expect(payload).toMatchObject({ current_price: 70, original_price: 100 });
    // Not written: everything this Apify row did not carry, so the extension's values remain.
    for (const column of ["affiliate_url", "image_url", "stock_status", "rating", "review_count"]) {
      expect(column in payload).toBe(false);
    }
  });
});
