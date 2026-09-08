import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, persistNormalizedListingObservationMock, revalidatePathMock, resolveShopeeManualFactsMock, runShopeeDealPipelineMock } =
  vi.hoisted(() => ({
    requireAdminMock: vi.fn(),
    persistNormalizedListingObservationMock: vi.fn(),
    revalidatePathMock: vi.fn(),
    resolveShopeeManualFactsMock: vi.fn(),
    runShopeeDealPipelineMock: vi.fn(),
  }));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/ingestion/observe-listing", () => ({ persistNormalizedListingObservation: persistNormalizedListingObservationMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));
vi.mock("@/shopee/analyze", () => ({
  resolveShopeeManualFacts: resolveShopeeManualFactsMock,
  runShopeeDealPipeline: runShopeeDealPipelineMock,
}));

import { addProductAction } from "./add-product-actions";
import { IDLE_ADD_PRODUCT_STATE } from "./add-product-types";

function formData(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }

  return data;
}

const SHOPEE_FIELDS = {
  productUrl: "https://shopee.com.my/Some-Item-i.123.456",
  marketplaceSlug: "shopee",
};

const RETAILER_FIELDS = {
  productUrl: "https://example-retailer.com.my/product/some-item",
  title: "Some Great Product",
  currentPrice: "99.90",
  marketplaceSlug: "lazada",
};

const SHOPEE_FACTS = {
  marketplace: "shopee" as const,
  itemId: "456",
  shopId: "123",
  title: "Some Item",
  canonicalUrl: "https://shopee.com.my/Some-Item-i.123.456",
  affiliateUrl: SHOPEE_FIELDS.productUrl,
  imageUrl: null,
  currentPrice: 100,
  priceQualifier: "NORMAL" as const,
  referencePrice: 150,
  currency: "MYR",
  availability: "in_stock" as const,
  shopName: "Some Shop",
};

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
  persistNormalizedListingObservationMock.mockResolvedValue({ ok: true, listingId: "listing-1", productId: "product-1", created: true, priceChanged: true });
  resolveShopeeManualFactsMock.mockResolvedValue({ status: "ok", facts: SHOPEE_FACTS });
});

describe("addProductAction — admin auth", () => {
  it("requires an authenticated admin context before doing anything else", async () => {
    requireAdminMock.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(addProductAction(IDLE_ADD_PRODUCT_STATE, formData(SHOPEE_FIELDS))).rejects.toThrow("NEXT_REDIRECT");
    expect(resolveShopeeManualFactsMock).not.toHaveBeenCalled();
    expect(persistNormalizedListingObservationMock).not.toHaveBeenCalled();
  });
});

describe("addProductAction — Shopee source reuses the existing pipeline (tests A, B, H)", () => {
  it("B: resolves facts via the existing resolveShopeeManualFacts, never asking for manually re-typed title/price", async () => {
    runShopeeDealPipelineMock.mockResolvedValue({ status: "WATCH", facts: SHOPEE_FACTS, discountPercent: 10, savingsAmount: 10, score: 40, verdictReason: "meh" });

    await addProductAction(IDLE_ADD_PRODUCT_STATE, formData(SHOPEE_FIELDS));

    expect(resolveShopeeManualFactsMock).toHaveBeenCalledWith(SHOPEE_FIELDS.productUrl);
  });

  it("A/H: enters the deal-analysis lifecycle via the EXACT existing runShopeeDealPipeline — same function the dedicated Shopee intake page uses, no duplicate/override options that could change judge behavior", async () => {
    runShopeeDealPipelineMock.mockResolvedValue({ status: "STRONG_DEAL", facts: SHOPEE_FACTS, discountPercent: 33, savingsAmount: 50, score: 88, verdictReason: "ok", dealId: "deal-1", listingId: "listing-1" });

    await addProductAction(IDLE_ADD_PRODUCT_STATE, formData(SHOPEE_FIELDS));

    expect(runShopeeDealPipelineMock).toHaveBeenCalledTimes(1);
    expect(runShopeeDealPipelineMock).toHaveBeenCalledWith(SHOPEE_FACTS);
    // No separate persistFactualFallback call — the Shopee pipeline itself owns persistence.
    expect(persistNormalizedListingObservationMock).not.toHaveBeenCalled();
  });

  it("C: a qualifying STRONG_DEAL result surfaces the real dealId — a normal active deal, not a fabricated one", async () => {
    runShopeeDealPipelineMock.mockResolvedValue({ status: "STRONG_DEAL", facts: SHOPEE_FACTS, discountPercent: 33, savingsAmount: 50, score: 88, verdictReason: "ok", dealId: "deal-1", listingId: "listing-1" });

    const result = await addProductAction(IDLE_ADD_PRODUCT_STATE, formData(SHOPEE_FIELDS));

    expect(result).toMatchObject({ status: "ok", outcome: "qualified_active_deal", dealId: "deal-1" });
  });

  it("H: existing recent-analysis reuse (cost-optimization) is surfaced, not silently treated as a fresh qualification", async () => {
    runShopeeDealPipelineMock.mockResolvedValue({
      status: "ALREADY_EXISTS",
      facts: SHOPEE_FACTS,
      discountPercent: 33,
      savingsAmount: 50,
      score: 88,
      verdictReason: "Recent analysis reused",
      dealId: "deal-1",
      listingId: "listing-1",
      recentAnalysisReused: true,
    });

    const result = await addProductAction(IDLE_ADD_PRODUCT_STATE, formData(SHOPEE_FIELDS));

    expect(result).toMatchObject({ status: "ok", outcome: "recent_analysis_reused", dealId: "deal-1" });
  });

  it("D/E: a non-qualifying WATCH result never force-publishes — no dealId, product remains stored-only", async () => {
    runShopeeDealPipelineMock.mockResolvedValue({ status: "WATCH", facts: SHOPEE_FACTS, discountPercent: 10, savingsAmount: 10, score: 40, verdictReason: "Below threshold." });

    const result = await addProductAction(IDLE_ADD_PRODUCT_STATE, formData(SHOPEE_FIELDS));

    expect(result).toMatchObject({ status: "ok", outcome: "not_qualifying" });
    expect(result.dealId).toBeUndefined();
  });

  it("D/E: NOT_A_DEAL never force-publishes", async () => {
    runShopeeDealPipelineMock.mockResolvedValue({ status: "NOT_A_DEAL", reason: "PRICE_NOT_LOWER", facts: SHOPEE_FACTS });

    const result = await addProductAction(IDLE_ADD_PRODUCT_STATE, formData(SHOPEE_FIELDS));

    expect(result).toMatchObject({ status: "ok", outcome: "not_qualifying" });
    expect(result.dealId).toBeUndefined();
  });

  it("falls back to factual-only persistence when Shopee auto-extraction cannot complete for this link, using admin-supplied fallback fields", async () => {
    resolveShopeeManualFactsMock.mockResolvedValue({ status: "NEEDS_PRODUCT_DATA", reason: "Could not read price.", shopId: "123", itemId: "456" });

    const result = await addProductAction(
      IDLE_ADD_PRODUCT_STATE,
      formData({ ...SHOPEE_FIELDS, title: "Fallback Title", currentPrice: "80" })
    );

    expect(runShopeeDealPipelineMock).not.toHaveBeenCalled();
    expect(persistNormalizedListingObservationMock).toHaveBeenCalledWith(expect.objectContaining({ marketplaceSlug: "shopee", title: "Fallback Title", currentPrice: 80 }));
    expect(result).toMatchObject({ status: "ok", outcome: "analysis_unavailable" });
  });

  it("reports an error (rather than a fabricated success) when Shopee extraction fails and no fallback fields were given", async () => {
    resolveShopeeManualFactsMock.mockResolvedValue({ status: "NEEDS_PRODUCT_DATA", reason: "Could not read price.", shopId: "123", itemId: "456" });

    const result = await addProductAction(IDLE_ADD_PRODUCT_STATE, formData(SHOPEE_FIELDS));

    expect(result.status).toBe("error");
    expect(persistNormalizedListingObservationMock).not.toHaveBeenCalled();
  });
});

describe("addProductAction — unsupported (non-Shopee) source (test F)", () => {
  it("F: stores factual product/listing without fabricating qualification, via the shared persistence boundary", async () => {
    const result = await addProductAction(IDLE_ADD_PRODUCT_STATE, formData(RETAILER_FIELDS));

    expect(resolveShopeeManualFactsMock).not.toHaveBeenCalled();
    expect(runShopeeDealPipelineMock).not.toHaveBeenCalled();
    expect(persistNormalizedListingObservationMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: "ok", outcome: "analysis_unavailable" });
    expect(result.dealId).toBeUndefined();
  });

  it("F: message clearly states automatic deal analysis is unavailable", async () => {
    const result = await addProductAction(IDLE_ADD_PRODUCT_STATE, formData(RETAILER_FIELDS));

    expect(result.message).toMatch(/stored successfully/i);
    expect(result.message).toMatch(/automatic deal analysis unavailable/i);
  });

  it("rejects a blank title for a source with no auto-extraction", async () => {
    const result = await addProductAction(IDLE_ADD_PRODUCT_STATE, formData({ ...RETAILER_FIELDS, title: "" }));

    expect(result.status).toBe("error");
    expect(persistNormalizedListingObservationMock).not.toHaveBeenCalled();
  });

  it("rejects a non-positive current price", async () => {
    const result = await addProductAction(IDLE_ADD_PRODUCT_STATE, formData({ ...RETAILER_FIELDS, currentPrice: "0" }));

    expect(result.status).toBe("error");
  });

  it("rejects an invalid product URL", async () => {
    const result = await addProductAction(IDLE_ADD_PRODUCT_STATE, formData({ ...RETAILER_FIELDS, productUrl: "not a url" }));

    expect(result.status).toBe("error");
  });

  it("rejects a missing marketplace/source", async () => {
    const result = await addProductAction(IDLE_ADD_PRODUCT_STATE, formData({ ...RETAILER_FIELDS, marketplaceSlug: "" }));

    expect(result.status).toBe("error");
  });

  it("rejects a reference price that isn't actually higher than the current price", async () => {
    const result = await addProductAction(IDLE_ADD_PRODUCT_STATE, formData({ ...RETAILER_FIELDS, referencePrice: "50" }));

    expect(result.status).toBe("error");
  });

  it("derives a stable externalProductId from the URL so resubmitting the same URL is idempotent", async () => {
    await addProductAction(IDLE_ADD_PRODUCT_STATE, formData(RETAILER_FIELDS));
    await addProductAction(IDLE_ADD_PRODUCT_STATE, formData(RETAILER_FIELDS));

    const [firstCall] = persistNormalizedListingObservationMock.mock.calls[0];
    const [secondCall] = persistNormalizedListingObservationMock.mock.calls[1];

    expect(firstCall.externalProductId).toBe(secondCall.externalProductId);
  });

  it("passes optional fields through only when provided", async () => {
    await addProductAction(
      IDLE_ADD_PRODUCT_STATE,
      formData({ ...RETAILER_FIELDS, referencePrice: "149.90", affiliateUrl: "https://aff.example.com/x", categorySlug: "electronics", imageUrl: "https://img.example.com/p.jpg" })
    );

    const [call] = persistNormalizedListingObservationMock.mock.calls[0];

    expect(call.originalPrice).toBe(149.9);
    expect(call.affiliateUrl).toBe("https://aff.example.com/x");
    expect(call.categorySlug).toBe("electronics");
    expect(call.imageUrl).toBe("https://img.example.com/p.jpg");
  });

  it("surfaces a safe error message when the shared boundary reports failure, without throwing", async () => {
    persistNormalizedListingObservationMock.mockResolvedValue({ ok: false, code: "validation_failed", reason: "bad data" });

    const result = await addProductAction(IDLE_ADD_PRODUCT_STATE, formData(RETAILER_FIELDS));

    expect(result.status).toBe("error");
  });

  it("returns a safe error state if persistence throws unexpectedly", async () => {
    persistNormalizedListingObservationMock.mockRejectedValue(new Error("db unreachable"));

    const result = await addProductAction(IDLE_ADD_PRODUCT_STATE, formData(RETAILER_FIELDS));

    expect(result.status).toBe("error");
  });
});

describe("addProductAction — DealJudge thresholds untouched (test G)", () => {
  it("G: never passes threshold-altering options into runShopeeDealPipeline — the existing judge/thresholds decide alone", async () => {
    runShopeeDealPipelineMock.mockResolvedValue({ status: "WATCH", facts: SHOPEE_FACTS, discountPercent: 10, savingsAmount: 10, score: 40, verdictReason: "meh" });

    await addProductAction(IDLE_ADD_PRODUCT_STATE, formData(SHOPEE_FIELDS));

    const [, options] = runShopeeDealPipelineMock.mock.calls[0];

    expect(options).toBeUndefined();
  });
});
