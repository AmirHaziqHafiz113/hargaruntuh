import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, backfillProductCategoriesMock, revalidatePathMock, countChain } = vi.hoisted(() => {
  const countChain = { select: vi.fn(), not: vi.fn() };

  return {
    requireAdminMock: vi.fn(),
    backfillProductCategoriesMock: vi.fn(),
    revalidatePathMock: vi.fn(),
    countChain,
  };
});

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/ingestion/category-backfill", () => ({ backfillProductCategories: backfillProductCategoriesMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));
vi.mock("@/lib/supabase-admin", () => ({
  supabaseAdmin: { from: vi.fn(() => countChain) },
}));

import { applyCategoryReconciliationAction, runCategoryReconciliationDryRunAction } from "./category-reconciliation-actions";
import { IDLE_CATEGORY_RECONCILIATION_APPLY_STATE, IDLE_CATEGORY_RECONCILIATION_DRY_RUN_STATE } from "./category-reconciliation-types";

const EMPTY_FORM_DATA = new FormData();

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
  countChain.select.mockReturnValue(countChain);
  countChain.not.mockResolvedValue({ count: 420, error: null });
});

describe("runCategoryReconciliationDryRunAction", () => {
  it("F: requires an authenticated admin context before doing anything else", async () => {
    backfillProductCategoriesMock.mockResolvedValue({ dryRun: true, scanned: 0, candidates: [], applied: 0 });

    await runCategoryReconciliationDryRunAction(IDLE_CATEGORY_RECONCILIATION_DRY_RUN_STATE, EMPTY_FORM_DATA);

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });

  it("F: propagates requireAdmin's rejection (e.g. redirect) rather than swallowing it", async () => {
    requireAdminMock.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(
      runCategoryReconciliationDryRunAction(IDLE_CATEGORY_RECONCILIATION_DRY_RUN_STATE, EMPTY_FORM_DATA)
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(backfillProductCategoriesMock).not.toHaveBeenCalled();
  });

  it("A: delegates to the existing backfill with dryRun: true — zero writes possible through this path", async () => {
    backfillProductCategoriesMock.mockResolvedValue({ dryRun: true, scanned: 0, candidates: [], applied: 0 });

    await runCategoryReconciliationDryRunAction(IDLE_CATEGORY_RECONCILIATION_DRY_RUN_STATE, EMPTY_FORM_DATA);

    expect(backfillProductCategoriesMock).toHaveBeenCalledWith({ dryRun: true });
  });

  it("G: reports the counts and example mappings the admin UI displays", async () => {
    backfillProductCategoriesMock.mockResolvedValue({
      dryRun: true,
      scanned: 5,
      applied: 0,
      candidates: [
        { productId: "p1", productName: "Razer BlackShark V2 X Gaming Headset", matchedCategorySlug: "gaming", matchedCategoryName: "Gaming", matchSource: "product-name" },
        { productId: "p2", productName: "ASUS ROG Gaming Laptop", matchedCategorySlug: "gaming", matchedCategoryName: "Gaming", matchSource: "product-name" },
        { productId: "p3", productName: "Panasonic Rice Cooker", matchedCategorySlug: "home-living", matchedCategoryName: "Home & Living", matchSource: "listing-title" },
      ],
    });

    const state = await runCategoryReconciliationDryRunAction(IDLE_CATEGORY_RECONCILIATION_DRY_RUN_STATE, EMPTY_FORM_DATA);

    expect(state).toMatchObject({ status: "ok", alreadyCategorized: 420, scanned: 5, matched: 3, unmatched: 2 });
    expect(state.examples).toHaveLength(3);
    expect(state.examples?.[0]).toEqual({
      productName: "Razer BlackShark V2 X Gaming Headset",
      categoryName: "Gaming",
      source: "title rule",
    });
    expect(state.examples?.[2]).toEqual({
      productName: "Panasonic Rice Cooker",
      categoryName: "Home & Living",
      source: "title rule (listing title)",
    });
  });

  it("reports 0 already-categorized (never blocking the dry run) if that count query fails", async () => {
    countChain.not.mockResolvedValue({ count: null, error: { message: "db unreachable" } });
    backfillProductCategoriesMock.mockResolvedValue({ dryRun: true, scanned: 1, applied: 0, candidates: [] });

    const state = await runCategoryReconciliationDryRunAction(IDLE_CATEGORY_RECONCILIATION_DRY_RUN_STATE, EMPTY_FORM_DATA);

    expect(state).toMatchObject({ status: "ok", alreadyCategorized: 0 });
  });

  it("does not fabricate examples beyond what the mapper actually produced", async () => {
    backfillProductCategoriesMock.mockResolvedValue({ dryRun: true, scanned: 2, applied: 0, candidates: [] });

    const state = await runCategoryReconciliationDryRunAction(IDLE_CATEGORY_RECONCILIATION_DRY_RUN_STATE, EMPTY_FORM_DATA);

    expect(state.examples).toEqual([]);
  });

  it("returns a safe error state if the scan throws, never leaking the raw error", async () => {
    backfillProductCategoriesMock.mockRejectedValue(new Error("db unreachable"));

    const state = await runCategoryReconciliationDryRunAction(IDLE_CATEGORY_RECONCILIATION_DRY_RUN_STATE, EMPTY_FORM_DATA);

    expect(state.status).toBe("error");
  });
});

describe("applyCategoryReconciliationAction", () => {
  it("F: requires an authenticated admin context before doing anything else", async () => {
    backfillProductCategoriesMock.mockResolvedValue({ dryRun: false, scanned: 0, candidates: [], applied: 0 });

    await applyCategoryReconciliationAction(IDLE_CATEGORY_RECONCILIATION_APPLY_STATE, EMPTY_FORM_DATA);

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });

  it("B: delegates to the existing backfill with dryRun: false — the only path that can write", async () => {
    backfillProductCategoriesMock.mockResolvedValue({ dryRun: false, scanned: 0, candidates: [], applied: 0 });

    await applyCategoryReconciliationAction(IDLE_CATEGORY_RECONCILIATION_APPLY_STATE, EMPTY_FORM_DATA);

    expect(backfillProductCategoriesMock).toHaveBeenCalledWith({ dryRun: false });
  });

  it("reports updated/skipped/still-uncategorized computed from the backfill result", async () => {
    backfillProductCategoriesMock.mockResolvedValue({
      dryRun: false,
      scanned: 10,
      applied: 7,
      candidates: [
        { productId: "p1", productName: "A", matchedCategorySlug: "gaming" },
        { productId: "p2", productName: "B", matchedCategorySlug: "gaming" },
        { productId: "p3", productName: "C", matchedCategorySlug: "electronics" },
        { productId: "p4", productName: "D", matchedCategorySlug: "electronics" },
        { productId: "p5", productName: "E", matchedCategorySlug: "electronics" },
        { productId: "p6", productName: "F", matchedCategorySlug: "electronics" },
        { productId: "p7", productName: "G", matchedCategorySlug: "electronics" },
        { productId: "p8", productName: "H", matchedCategorySlug: "electronics" },
      ],
    });

    const state = await applyCategoryReconciliationAction(IDLE_CATEGORY_RECONCILIATION_APPLY_STATE, EMPTY_FORM_DATA);

    expect(state).toMatchObject({ status: "ok", updated: 7, skipped: 1, stillUncategorized: 3 });
  });

  it("E: applying with nothing left to match (a second run) is idempotent — zero updates, zero skips", async () => {
    backfillProductCategoriesMock.mockResolvedValue({ dryRun: false, scanned: 0, candidates: [], applied: 0 });

    const state = await applyCategoryReconciliationAction(IDLE_CATEGORY_RECONCILIATION_APPLY_STATE, EMPTY_FORM_DATA);

    expect(state).toMatchObject({ status: "ok", updated: 0, skipped: 0, stillUncategorized: 0 });
  });

  it("revalidates the admin products page, the public homepage/products list, and each touched category page", async () => {
    backfillProductCategoriesMock.mockResolvedValue({
      dryRun: false,
      scanned: 2,
      applied: 2,
      candidates: [
        { productId: "p1", productName: "A", matchedCategorySlug: "gaming" },
        { productId: "p2", productName: "B", matchedCategorySlug: "electronics" },
      ],
    });

    await applyCategoryReconciliationAction(IDLE_CATEGORY_RECONCILIATION_APPLY_STATE, EMPTY_FORM_DATA);

    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/products");
    expect(revalidatePathMock).toHaveBeenCalledWith("/");
    expect(revalidatePathMock).toHaveBeenCalledWith("/products");
    expect(revalidatePathMock).toHaveBeenCalledWith("/category/gaming");
    expect(revalidatePathMock).toHaveBeenCalledWith("/category/electronics");
  });

  it("returns a safe error state if the apply throws, never leaking the raw error", async () => {
    backfillProductCategoriesMock.mockRejectedValue(new Error("db unreachable"));

    const state = await applyCategoryReconciliationAction(IDLE_CATEGORY_RECONCILIATION_APPLY_STATE, EMPTY_FORM_DATA);

    expect(state.status).toBe("error");
  });
});
