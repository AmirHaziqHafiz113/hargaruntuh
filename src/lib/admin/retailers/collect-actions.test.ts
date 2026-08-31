import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, runProductCollectionMock, revalidatePathMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  runProductCollectionMock: vi.fn(),
  revalidatePathMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/operations/retailers/collect-runner", () => ({ runProductCollection: runProductCollectionMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));

import { collectProductsAction } from "./collect-actions";
import { IDLE_COLLECT_PRODUCTS_STATE } from "./collect-types";

const SOURCE_ID = "11111111-1111-1111-1111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
});

describe("collectProductsAction", () => {
  it("calls requireAdmin() before doing anything else", async () => {
    runProductCollectionMock.mockResolvedValue({ status: "not_found" });

    await collectProductsAction(SOURCE_ID, IDLE_COLLECT_PRODUCTS_STATE, new FormData());

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed id without calling the runner", async () => {
    const result = await collectProductsAction("not-a-uuid", IDLE_COLLECT_PRODUCTS_STATE, new FormData());

    expect(result.status).toBe("error");
    expect(runProductCollectionMock).not.toHaveBeenCalled();
  });

  it("maps a successful collection into a safe summary and revalidates admin surfaces", async () => {
    runProductCollectionMock.mockResolvedValue({
      status: "ok",
      summary: {
        pagesChecked: 10,
        confirmedProducts: 7,
        priceObservable: 5,
        skippedNoPrice: 2,
        extractionFailures: 3,
        errors: 0,
        qualityFlagged: false,
        qualityReason: null,
      },
      ingestion: { status: "ok", importRunId: "run-1", importStatus: "succeeded", created: 3, updated: 2 },
    });

    const result = await collectProductsAction(SOURCE_ID, IDLE_COLLECT_PRODUCTS_STATE, new FormData());

    expect(result).toEqual({
      status: "ok",
      summary: {
        pagesChecked: 10,
        confirmedProducts: 7,
        priceObservable: 5,
        skippedNoPrice: 2,
        extractionFailures: 3,
        errors: 0,
        ingested: 5,
        qualityFlagged: false,
        qualityReason: null,
      },
    });
    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/sources");
    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/imports");
  });

  it("reports zero ingested and folds in an ingestion-level error when the real ingestion pass itself fails", async () => {
    runProductCollectionMock.mockResolvedValue({
      status: "ok",
      summary: {
        pagesChecked: 5,
        confirmedProducts: 3,
        priceObservable: 3,
        skippedNoPrice: 0,
        extractionFailures: 2,
        errors: 0,
        qualityFlagged: false,
        qualityReason: null,
      },
      ingestion: { status: "error", reason: "source_busy", inFlightRunId: "run-2" },
    });

    const result = await collectProductsAction(SOURCE_ID, IDLE_COLLECT_PRODUCTS_STATE, new FormData());

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.summary.ingested).toBe(0);
    expect(result.summary.errors).toBe(1);
  });

  it("surfaces the quality-guard flag through to the admin summary", async () => {
    runProductCollectionMock.mockResolvedValue({
      status: "ok",
      summary: {
        pagesChecked: 10,
        confirmedProducts: 1,
        priceObservable: 1,
        skippedNoPrice: 0,
        extractionFailures: 9,
        errors: 0,
        qualityFlagged: true,
        qualityReason: "Only 1 of 10 checked pages were recognized as products (10%).",
      },
      ingestion: { status: "ok", importRunId: "run-1", importStatus: "succeeded", created: 1, updated: 0 },
    });

    const result = await collectProductsAction(SOURCE_ID, IDLE_COLLECT_PRODUCTS_STATE, new FormData());

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.summary.qualityFlagged).toBe(true);
    expect(result.summary.qualityReason).toContain("1 of 10");
  });

  it("returns a safe message for a source with no products discovered yet", async () => {
    runProductCollectionMock.mockResolvedValue({ status: "no_products_discovered" });

    const result = await collectProductsAction(SOURCE_ID, IDLE_COLLECT_PRODUCTS_STATE, new FormData());

    expect(result).toEqual({
      status: "error",
      message: "No product pages have been discovered yet — run Discover Site first.",
    });
  });

  it("returns a generic message on an internal error", async () => {
    runProductCollectionMock.mockResolvedValue({ status: "error" });

    const result = await collectProductsAction(SOURCE_ID, IDLE_COLLECT_PRODUCTS_STATE, new FormData());

    expect(result).toEqual({ status: "error", message: "Collection failed. Please try again." });
  });
});
