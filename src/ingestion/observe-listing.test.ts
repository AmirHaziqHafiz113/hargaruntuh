import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  loadMarketplaceIdsMock,
  loadCategoryIdsMock,
  resolveMerchantIdMock,
  persistListingMock,
  insertPriceHistoryMock,
  shouldRecordPriceHistorySnapshotMock,
} = vi.hoisted(() => ({
  loadMarketplaceIdsMock: vi.fn(),
  loadCategoryIdsMock: vi.fn(),
  resolveMerchantIdMock: vi.fn(),
  persistListingMock: vi.fn(),
  insertPriceHistoryMock: vi.fn(),
  shouldRecordPriceHistorySnapshotMock: vi.fn(),
}));

vi.mock("./repository", () => ({
  loadMarketplaceIds: loadMarketplaceIdsMock,
  loadCategoryIds: loadCategoryIdsMock,
  resolveMerchantId: resolveMerchantIdMock,
  persistListing: persistListingMock,
  insertPriceHistory: insertPriceHistoryMock,
  shouldRecordPriceHistorySnapshot: shouldRecordPriceHistorySnapshotMock,
}));

import { persistNormalizedListingObservation } from "./observe-listing";
import type { NormalizedListing } from "./types";

function listing(overrides: Partial<NormalizedListing> = {}): NormalizedListing {
  return {
    marketplaceSlug: "senheng",
    externalProductId: "https://www.senheng.com.my/product/10kg-washer-dryer-hd100-a357s8/",
    title: "10kg Heat Pump Dryer",
    externalMerchantId: "senheng",
    merchantName: "Senheng",
    currentPrice: 2599,
    currency: "MYR",
    productUrl: "https://www.senheng.com.my/product/10kg-washer-dryer-hd100-a357s8/",
    originalPrice: 4999,
    stockStatus: "in_stock",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  loadMarketplaceIdsMock.mockResolvedValue(new Map([["senheng", "marketplace-1"]]));
  loadCategoryIdsMock.mockResolvedValue(new Map());
  resolveMerchantIdMock.mockResolvedValue("merchant-1");
  persistListingMock.mockResolvedValue({ listingId: "listing-1", created: true, priceChanged: true });
  insertPriceHistoryMock.mockResolvedValue(undefined);
  // Mirrors the real function's priceChanged passthrough — the dedicated
  // weekly-snapshot timing scenarios are covered separately in
  // src/ingestion/shouldRecordPriceHistorySnapshot.test.ts.
  shouldRecordPriceHistorySnapshotMock.mockImplementation(async (_listingId: string, priceChanged: boolean) => priceChanged);
});

describe("persistNormalizedListingObservation — no import_runs, no runIngestion() involvement", () => {
  it("validates, resolves marketplace/merchant, persists the listing, and records the opening price_history row", async () => {
    const result = await persistNormalizedListingObservation(listing());

    expect(result).toEqual({ ok: true, listingId: "listing-1", created: true, priceChanged: true });
    expect(resolveMerchantIdMock).toHaveBeenCalledWith(
      expect.objectContaining({ marketplaceId: "marketplace-1", externalMerchantId: "senheng", name: "Senheng" })
    );
    expect(persistListingMock).toHaveBeenCalledWith(
      expect.objectContaining({ currentPrice: 2599, originalPrice: 4999 }),
      expect.objectContaining({ marketplaceId: "marketplace-1", merchantId: "merchant-1", categoryId: null })
    );
    expect(insertPriceHistoryMock).toHaveBeenCalledWith("listing-1", 2599, 4999);
  });

  it("F: skips insertPriceHistory when the price did not change and no weekly snapshot is due", async () => {
    persistListingMock.mockResolvedValue({ listingId: "listing-1", created: false, priceChanged: false });
    shouldRecordPriceHistorySnapshotMock.mockResolvedValue(false);

    const result = await persistNormalizedListingObservation(listing());

    expect(result).toEqual({ ok: true, listingId: "listing-1", created: false, priceChanged: false });
    expect(insertPriceHistoryMock).not.toHaveBeenCalled();
  });

  it("G: records an unchanged price anyway when shouldRecordPriceHistorySnapshot says a weekly snapshot is due", async () => {
    persistListingMock.mockResolvedValue({ listingId: "listing-1", created: false, priceChanged: false });
    shouldRecordPriceHistorySnapshotMock.mockResolvedValue(true);

    const result = await persistNormalizedListingObservation(listing());

    expect(result).toEqual({ ok: true, listingId: "listing-1", created: false, priceChanged: false });
    expect(shouldRecordPriceHistorySnapshotMock).toHaveBeenCalledWith("listing-1", false);
    expect(insertPriceHistoryMock).toHaveBeenCalledWith("listing-1", 2599, 4999);
  });

  it("H: a genuine price change always records immediately, regardless of shouldRecordPriceHistorySnapshot's own timing logic", async () => {
    persistListingMock.mockResolvedValue({ listingId: "listing-1", created: false, priceChanged: true });

    const result = await persistNormalizedListingObservation(listing());

    expect(result).toEqual({ ok: true, listingId: "listing-1", created: false, priceChanged: true });
    expect(insertPriceHistoryMock).toHaveBeenCalledWith("listing-1", 2599, 4999);
  });

  it("rejects an invalid listing with validation_failed — never touches marketplace/merchant/persist at all", async () => {
    const result = await persistNormalizedListingObservation(listing({ imageUrl: "/relative/path.jpg" }));

    expect(result).toEqual({ ok: false, code: "validation_failed", reason: "imageUrl:invalid_url" });
    expect(loadMarketplaceIdsMock).not.toHaveBeenCalled();
    expect(persistListingMock).not.toHaveBeenCalled();
  });

  it("rejects an unknown marketplace slug without auto-creating one", async () => {
    loadMarketplaceIdsMock.mockResolvedValue(new Map());

    const result = await persistNormalizedListingObservation(listing());

    expect(result).toEqual({ ok: false, code: "unknown_marketplace", reason: 'Unknown marketplace slug "senheng"' });
    expect(persistListingMock).not.toHaveBeenCalled();
  });

  it("returns persist_failed (never throws) when persistListing rejects", async () => {
    persistListingMock.mockRejectedValue(new Error("insert violates unique constraint"));

    const result = await persistNormalizedListingObservation(listing());

    expect(result).toEqual({ ok: false, code: "persist_failed", reason: "insert violates unique constraint" });
  });

  it("resolves an unknown category to null rather than rejecting the observation", async () => {
    loadCategoryIdsMock.mockResolvedValue(new Map());

    const result = await persistNormalizedListingObservation(listing({ categorySlug: "not-a-real-category" }));

    expect(result.ok).toBe(true);
    expect(persistListingMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ categoryId: null }));
  });

  describe("shared category resolver fallback (category-resolver.ts)", () => {
    it("classifies from the title when no categorySlug was supplied at all", async () => {
      loadCategoryIdsMock.mockResolvedValue(new Map([["appliances", "cat-appliances"]]));

      await persistNormalizedListingObservation(listing({ title: "10kg Heat Pump Dryer", categorySlug: undefined }));

      expect(persistListingMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ categoryId: "cat-appliances" }));
    });

    it("uses an explicit, valid categorySlug directly, without falling back to title classification", async () => {
      loadCategoryIdsMock.mockResolvedValue(new Map([["appliances", "cat-appliances"], ["electronics", "cat-electronics"]]));

      await persistNormalizedListingObservation(listing({ title: "10kg Heat Pump Dryer", categorySlug: "electronics" }));

      expect(persistListingMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ categoryId: "cat-electronics" }));
    });

    it("falls back to title classification when the supplied categorySlug is unknown/invalid", async () => {
      loadCategoryIdsMock.mockResolvedValue(new Map([["appliances", "cat-appliances"]]));

      await persistNormalizedListingObservation(listing({ title: "10kg Heat Pump Dryer", categorySlug: "not-a-real-category" }));

      expect(persistListingMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ categoryId: "cat-appliances" }));
    });

    it("leaves categoryId null when neither an explicit category nor the title yields a confident match", async () => {
      loadCategoryIdsMock.mockResolvedValue(new Map([["appliances", "cat-appliances"]]));

      await persistNormalizedListingObservation(listing({ title: "Special Offer Bundle Pack", categorySlug: undefined }));

      expect(persistListingMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ categoryId: null }));
    });
  });
});
