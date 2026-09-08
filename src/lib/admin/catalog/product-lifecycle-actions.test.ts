import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, revalidatePathMock, fromSpy } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  revalidatePathMock: vi.fn(),
  fromSpy: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import {
  archiveProductAction,
  hideProductAction,
  restoreProductAction,
  unhideProductAction,
} from "./product-lifecycle-actions";
import { IDLE_PRODUCT_LIFECYCLE_STATE } from "./product-lifecycle-types";

const PRODUCT_ID = "11111111-1111-1111-1111-111111111111";
const EMPTY_FORM_DATA = new FormData();

function readChain(status: string | null) {
  return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: status ? { status } : null, error: null }) }) }) };
}

function updateChain() {
  // `chain` is a duck-typed thenable (has `.then`) so `await
  // supabaseAdmin.from(...).update(...).eq(...).eq(...)` resolves correctly
  // regardless of how many `.eq()` calls are chained — every method just
  // returns the SAME chain object.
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
});

describe("product lifecycle actions — admin auth (test J)", () => {
  it("J: hide requires an authenticated admin context before touching the database", async () => {
    requireAdminMock.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(hideProductAction(PRODUCT_ID, IDLE_PRODUCT_LIFECYCLE_STATE, EMPTY_FORM_DATA)).rejects.toThrow("NEXT_REDIRECT");
    expect(fromSpy).not.toHaveBeenCalled();
  });
});

describe("hideProductAction (test D)", () => {
  it("D: hides an active product", async () => {
    fromSpy.mockReturnValueOnce(readChain("active")).mockReturnValueOnce(updateChain());

    const result = await hideProductAction(PRODUCT_ID, IDLE_PRODUCT_LIFECYCLE_STATE, EMPTY_FORM_DATA);

    expect(result.status).toBe("ok");
  });

  it("refuses to hide an already-archived product", async () => {
    fromSpy.mockReturnValueOnce(readChain("archived"));

    const result = await hideProductAction(PRODUCT_ID, IDLE_PRODUCT_LIFECYCLE_STATE, EMPTY_FORM_DATA);

    expect(result.status).toBe("error");
  });

  it("H: only ever touches the products table — never listings/deals/price_history", async () => {
    fromSpy.mockReturnValueOnce(readChain("active")).mockReturnValueOnce(updateChain());

    await hideProductAction(PRODUCT_ID, IDLE_PRODUCT_LIFECYCLE_STATE, EMPTY_FORM_DATA);

    for (const call of fromSpy.mock.calls) {
      expect(call[0]).toBe("products");
    }
  });

  it("revalidates public surfaces on success", async () => {
    fromSpy.mockReturnValueOnce(readChain("active")).mockReturnValueOnce(updateChain());

    await hideProductAction(PRODUCT_ID, IDLE_PRODUCT_LIFECYCLE_STATE, EMPTY_FORM_DATA);

    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/products");
    expect(revalidatePathMock).toHaveBeenCalledWith("/");
    expect(revalidatePathMock).toHaveBeenCalledWith("/products");
    expect(revalidatePathMock).toHaveBeenCalledWith("/deals");
    expect(revalidatePathMock).toHaveBeenCalledWith("/search");
  });
});

describe("unhideProductAction (test E)", () => {
  it("E: restores normal eligibility from hidden -> active", async () => {
    fromSpy.mockReturnValueOnce(readChain("hidden")).mockReturnValueOnce(updateChain());

    const result = await unhideProductAction(PRODUCT_ID, IDLE_PRODUCT_LIFECYCLE_STATE, EMPTY_FORM_DATA);

    expect(result.status).toBe("ok");
  });

  it("refuses to unhide a product that isn't hidden", async () => {
    fromSpy.mockReturnValueOnce(readChain("active"));

    const result = await unhideProductAction(PRODUCT_ID, IDLE_PRODUCT_LIFECYCLE_STATE, EMPTY_FORM_DATA);

    expect(result.status).toBe("error");
  });
});

describe("archiveProductAction (test F)", () => {
  it("F: archives an active product", async () => {
    fromSpy.mockReturnValueOnce(readChain("active")).mockReturnValueOnce(updateChain());

    const result = await archiveProductAction(PRODUCT_ID, IDLE_PRODUCT_LIFECYCLE_STATE, EMPTY_FORM_DATA);

    expect(result.status).toBe("ok");
  });

  it("F: archives a hidden product too", async () => {
    fromSpy.mockReturnValueOnce(readChain("hidden")).mockReturnValueOnce(updateChain());

    const result = await archiveProductAction(PRODUCT_ID, IDLE_PRODUCT_LIFECYCLE_STATE, EMPTY_FORM_DATA);

    expect(result.status).toBe("ok");
  });

  it("archiving an already-archived product is refused, not silently repeated", async () => {
    fromSpy.mockReturnValueOnce(readChain("archived"));

    const result = await archiveProductAction(PRODUCT_ID, IDLE_PRODUCT_LIFECYCLE_STATE, EMPTY_FORM_DATA);

    expect(result.status).toBe("error");
  });
});

describe("restoreProductAction (test G)", () => {
  it("G: restores an archived product back to active", async () => {
    fromSpy.mockReturnValueOnce(readChain("archived")).mockReturnValueOnce(updateChain());

    const result = await restoreProductAction(PRODUCT_ID, IDLE_PRODUCT_LIFECYCLE_STATE, EMPTY_FORM_DATA);

    expect(result.status).toBe("ok");
  });

  it("refuses to restore a product that isn't archived", async () => {
    fromSpy.mockReturnValueOnce(readChain("active"));

    const result = await restoreProductAction(PRODUCT_ID, IDLE_PRODUCT_LIFECYCLE_STATE, EMPTY_FORM_DATA);

    expect(result.status).toBe("error");
  });
});

describe("product not found", () => {
  it("returns a safe error when the product id doesn't resolve to any row", async () => {
    fromSpy.mockReturnValueOnce(readChain(null));

    const result = await hideProductAction(PRODUCT_ID, IDLE_PRODUCT_LIFECYCLE_STATE, EMPTY_FORM_DATA);

    expect(result).toEqual({ status: "error", message: "Product not found." });
  });
});
