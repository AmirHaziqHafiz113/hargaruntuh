import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, requestProductCollectionMock, revalidatePathMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  requestProductCollectionMock: vi.fn(),
  revalidatePathMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/operations/retailers/collect-runner", () => ({ requestProductCollection: requestProductCollectionMock }));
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
    requestProductCollectionMock.mockResolvedValue({ status: "not_found" });

    await collectProductsAction(SOURCE_ID, IDLE_COLLECT_PRODUCTS_STATE, new FormData());

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed id without calling the runner", async () => {
    const result = await collectProductsAction("not-a-uuid", IDLE_COLLECT_PRODUCTS_STATE, new FormData());

    expect(result.status).toBe("error");
    expect(requestProductCollectionMock).not.toHaveBeenCalled();
  });

  it("returns queued and revalidates admin surfaces on success, without waiting for any collection", async () => {
    requestProductCollectionMock.mockResolvedValue({ status: "queued", importRunId: "run-1" });

    const result = await collectProductsAction(SOURCE_ID, IDLE_COLLECT_PRODUCTS_STATE, new FormData());

    expect(result).toEqual({ status: "queued", importRunId: "run-1" });
    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/imports");
    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/sources");
  });

  it("returns already_queued without revalidating a second time for a duplicate click", async () => {
    requestProductCollectionMock.mockResolvedValue({ status: "already_queued", importRunId: "run-1" });

    const result = await collectProductsAction(SOURCE_ID, IDLE_COLLECT_PRODUCTS_STATE, new FormData());

    expect(result).toEqual({ status: "already_queued", importRunId: "run-1" });
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  it("returns a safe message for a source with no products discovered yet", async () => {
    requestProductCollectionMock.mockResolvedValue({ status: "no_products_discovered" });

    const result = await collectProductsAction(SOURCE_ID, IDLE_COLLECT_PRODUCTS_STATE, new FormData());

    expect(result).toEqual({
      status: "error",
      message: 'No product pages have been discovered yet — run "Discover Deals" first.',
    });
  });

  it("returns a safe message when the source has no marketplace configured", async () => {
    requestProductCollectionMock.mockResolvedValue({ status: "marketplace_missing" });

    const result = await collectProductsAction(SOURCE_ID, IDLE_COLLECT_PRODUCTS_STATE, new FormData());

    expect(result).toEqual({ status: "error", message: "This source has no marketplace configured." });
  });

  it("returns a generic message on an internal error", async () => {
    requestProductCollectionMock.mockResolvedValue({ status: "error" });

    const result = await collectProductsAction(SOURCE_ID, IDLE_COLLECT_PRODUCTS_STATE, new FormData());

    expect(result).toEqual({ status: "error", message: "Could not queue collection. Please try again." });
  });
});
