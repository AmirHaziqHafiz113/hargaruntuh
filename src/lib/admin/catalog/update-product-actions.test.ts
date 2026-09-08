import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, loadCategoryIdsMock, revalidatePathMock, fromSpy } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  loadCategoryIdsMock: vi.fn(),
  revalidatePathMock: vi.fn(),
  fromSpy: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/ingestion/repository", () => ({ loadCategoryIds: loadCategoryIdsMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { updateListingUrlsAction, updateProductAction } from "./update-product-actions";
import { IDLE_UPDATE_PRODUCT_STATE } from "./update-product-types";

const PRODUCT_ID = "11111111-1111-1111-1111-111111111111";
const LISTING_ID = "22222222-2222-2222-2222-222222222222";

function formData(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }

  return data;
}

function updateChain() {
  const chain: Record<string, unknown> = {
    update: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    then: (resolve: (value: { error: null }) => void) => resolve({ error: null }),
  };

  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
  loadCategoryIdsMock.mockResolvedValue(new Map([["electronics", "cat-electronics"]]));
});

describe("updateProductAction", () => {
  it("requires an authenticated admin context", async () => {
    requireAdminMock.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(updateProductAction(PRODUCT_ID, IDLE_UPDATE_PRODUCT_STATE, formData({ name: "X" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("rejects a blank name", async () => {
    const result = await updateProductAction(PRODUCT_ID, IDLE_UPDATE_PRODUCT_STATE, formData({ name: "" }));

    expect(result.status).toBe("error");
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("updates name/brand/image/category via the shared category mapper, never a second resolver", async () => {
    fromSpy.mockReturnValueOnce(updateChain());

    const result = await updateProductAction(
      PRODUCT_ID,
      IDLE_UPDATE_PRODUCT_STATE,
      formData({ name: "New Name", brand: "Acme", imageUrl: "https://img.example.com/p.jpg", categorySlug: "electronics" })
    );

    expect(loadCategoryIdsMock).toHaveBeenCalled();
    expect(result.status).toBe("ok");
  });

  it("rejects an unknown category slug rather than silently clearing the category", async () => {
    const result = await updateProductAction(PRODUCT_ID, IDLE_UPDATE_PRODUCT_STATE, formData({ name: "X", categorySlug: "not-a-real-category" }));

    expect(result.status).toBe("error");
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("clears brand/image/category to null when left blank, rather than leaving stale values", async () => {
    const chain = updateChain();
    fromSpy.mockReturnValueOnce(chain);

    await updateProductAction(PRODUCT_ID, IDLE_UPDATE_PRODUCT_STATE, formData({ name: "X" }));

    expect(chain.update).toHaveBeenCalledWith(
      expect.objectContaining({ name: "X", brand: null, image_url: null, category_id: null })
    );
  });

  it("only ever touches the products table", async () => {
    fromSpy.mockReturnValueOnce(updateChain());

    await updateProductAction(PRODUCT_ID, IDLE_UPDATE_PRODUCT_STATE, formData({ name: "X" }));

    for (const call of fromSpy.mock.calls) {
      expect(call[0]).toBe("products");
    }
  });
});

describe("updateListingUrlsAction", () => {
  it("requires an authenticated admin context", async () => {
    requireAdminMock.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(
      updateListingUrlsAction(LISTING_ID, IDLE_UPDATE_PRODUCT_STATE, formData({ productUrl: "https://x.my/p" }))
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("rejects an invalid canonical product URL", async () => {
    const result = await updateListingUrlsAction(LISTING_ID, IDLE_UPDATE_PRODUCT_STATE, formData({ productUrl: "not a url" }));

    expect(result.status).toBe("error");
  });

  it("rejects an invalid affiliate URL", async () => {
    const result = await updateListingUrlsAction(
      LISTING_ID,
      IDLE_UPDATE_PRODUCT_STATE,
      formData({ productUrl: "https://x.my/p", affiliateUrl: "not a url" })
    );

    expect(result.status).toBe("error");
  });

  it("updates the listing's product/affiliate URL", async () => {
    const chain = updateChain();
    fromSpy.mockReturnValueOnce(chain);

    const result = await updateListingUrlsAction(
      LISTING_ID,
      IDLE_UPDATE_PRODUCT_STATE,
      formData({ productUrl: "https://x.my/p", affiliateUrl: "https://aff.example.com/x" })
    );

    expect(chain.update).toHaveBeenCalledWith({ product_url: "https://x.my/p", affiliate_url: "https://aff.example.com/x" });
    expect(result.status).toBe("ok");
  });

  it("clears affiliate_url to null when left blank", async () => {
    const chain = updateChain();
    fromSpy.mockReturnValueOnce(chain);

    await updateListingUrlsAction(LISTING_ID, IDLE_UPDATE_PRODUCT_STATE, formData({ productUrl: "https://x.my/p" }));

    expect(chain.update).toHaveBeenCalledWith({ product_url: "https://x.my/p", affiliate_url: null });
  });

  it("only ever touches the listings table", async () => {
    fromSpy.mockReturnValueOnce(updateChain());

    await updateListingUrlsAction(LISTING_ID, IDLE_UPDATE_PRODUCT_STATE, formData({ productUrl: "https://x.my/p" }));

    for (const call of fromSpy.mock.calls) {
      expect(call[0]).toBe("listings");
    }
  });
});
