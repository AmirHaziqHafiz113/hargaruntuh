import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, runProductPreviewMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  runProductPreviewMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/operations/retailers/preview-runner", () => ({ runProductPreview: runProductPreviewMock }));

import { previewProductsAction } from "./preview-actions";
import { IDLE_PREVIEW_PRODUCTS_STATE } from "./preview-types";

const SOURCE_ID = "11111111-1111-1111-1111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
});

describe("previewProductsAction", () => {
  it("calls requireAdmin() before doing anything else", async () => {
    runProductPreviewMock.mockResolvedValue({ status: "not_found" });

    await previewProductsAction(SOURCE_ID, IDLE_PREVIEW_PRODUCTS_STATE, new FormData());

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed id without calling the runner", async () => {
    const result = await previewProductsAction("not-a-uuid", IDLE_PREVIEW_PRODUCTS_STATE, new FormData());

    expect(result.status).toBe("error");
    expect(runProductPreviewMock).not.toHaveBeenCalled();
  });

  it("maps a successful preview into safe display rows and a summary", async () => {
    runProductPreviewMock.mockResolvedValue({
      status: "ok",
      result: {
        totalEligiblePages: 5,
        items: [
          {
            discoveredPageId: "p1",
            pageUrl: "https://www.example.com/product/1",
            status: "ok",
            discoveryPageType: "product",
            discoveryConfidence: 0.8,
            productOutcome: "confirmed_product",
            confirmationConfidence: 0.95,
            confirmationEvidence: ["Explicit structured Product type declaration", "SKU/productID present"],
            priceObservable: true,
            currentPrice: 99,
            referencePrice: 129,
            currency: "MYR",
            priceReason: "A valid current price was found from structured evidence",
            title: "Widget",
            identity: "SKU-1",
            sku: "SKU-1",
            availability: "in_stock",
            extractionMethod: "json-ld",
            ingestionReady: true,
            listing: { title: "Widget", currentPrice: 99, originalPrice: 129, currency: "MYR" },
            reasons: [],
            validationIssues: [],
            message: null,
          },
          {
            discoveredPageId: "p2",
            pageUrl: "https://www.example.com/product/2",
            status: "monitored",
            discoveryPageType: "product",
            discoveryConfidence: 0.8,
            productOutcome: "confirmed_product",
            confirmationConfidence: 0.85,
            confirmationEvidence: ["Explicit structured Product type declaration"],
            priceObservable: false,
            currentPrice: null,
            referencePrice: null,
            currency: "MYR",
            priceReason: "Product is out of stock — no current price is expected right now",
            title: "Gadget",
            identity: "SKU-2",
            sku: "SKU-2",
            availability: "out_of_stock",
            extractionMethod: "json-ld",
            ingestionReady: false,
            listing: null,
            reasons: [],
            validationIssues: [],
            message: null,
          },
          {
            discoveredPageId: "p3",
            pageUrl: "https://www.example.com/product/3",
            status: "fetch_failed",
            discoveryPageType: "product",
            discoveryConfidence: 0.8,
            productOutcome: "not_product",
            confirmationConfidence: 0,
            confirmationEvidence: [],
            priceObservable: false,
            currentPrice: null,
            referencePrice: null,
            currency: null,
            priceReason: "Not evaluated",
            title: null,
            identity: null,
            sku: null,
            availability: null,
            extractionMethod: null,
            ingestionReady: false,
            listing: null,
            reasons: [],
            validationIssues: [],
            message: "Fetch failed: timeout",
          },
        ],
      },
    });

    const result = await previewProductsAction(SOURCE_ID, IDLE_PREVIEW_PRODUCTS_STATE, new FormData());

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.summary).toEqual({
      totalEligiblePages: 5,
      previewedCount: 3,
      confirmedCount: 2,
      probableCount: 0,
      ingestionReadyCount: 1,
    });
    expect(result.rows[0]).toMatchObject({
      status: "ok",
      discoveryPageType: "product",
      productOutcome: "confirmed_product",
      title: "Widget",
      currentPrice: 99,
      referencePrice: 129,
      identity: "SKU-1",
      sku: "SKU-1",
      extractionMethod: "json-ld",
      ingestionReady: true,
    });
    expect(result.rows[1]).toMatchObject({
      status: "monitored",
      productOutcome: "confirmed_product",
      priceObservable: false,
      availability: "out_of_stock",
      ingestionReady: false,
    });
    expect(result.rows[2]).toMatchObject({ status: "fetch_failed", title: null, message: "Fetch failed: timeout" });
  });

  it("returns a safe message for a source that is not web-crawl", async () => {
    runProductPreviewMock.mockResolvedValue({ status: "not_web_crawl" });

    const result = await previewProductsAction(SOURCE_ID, IDLE_PREVIEW_PRODUCTS_STATE, new FormData());

    expect(result).toEqual({ status: "error", message: "This source is not a website source." });
  });

  it("returns a generic message on an internal error", async () => {
    runProductPreviewMock.mockResolvedValue({ status: "error" });

    const result = await previewProductsAction(SOURCE_ID, IDLE_PREVIEW_PRODUCTS_STATE, new FormData());

    expect(result).toEqual({ status: "error", message: "Preview failed. Please try again." });
  });
});
