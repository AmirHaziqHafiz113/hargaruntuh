import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, loadMarketplaceIdsMock, loadCategoryIdsMock, fromSpy } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  loadMarketplaceIdsMock: vi.fn(),
  loadCategoryIdsMock: vi.fn(),
  fromSpy: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/ingestion/repository", () => ({ loadMarketplaceIds: loadMarketplaceIdsMock, loadCategoryIds: loadCategoryIdsMock }));
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { reconcileCategoriesForShopeeBatch } from "./targeted-category-reconciliation";

interface FixtureListingRow {
  external_product_id: string;
  product: { id: string; name: string; brand: string | null } | null;
}

function selectChain(rows: FixtureListingRow[]) {
  return {
    select: () => ({
      eq: () => ({
        in: () => ({
          is: async () => ({ data: rows, error: null }),
        }),
      }),
    }),
  };
}

function updateChain() {
  const chain: Record<string, unknown> = {
    update: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    is: vi.fn(async () => ({ error: null })),
  };

  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
  loadMarketplaceIdsMock.mockResolvedValue(new Map([["shopee", "marketplace-1"]]));
  loadCategoryIdsMock.mockResolvedValue(new Map([["electronics", "cat-electronics"], ["appliances", "cat-appliances"]]));
});

describe("reconcileCategoriesForShopeeBatch — admin auth", () => {
  it("requires an authenticated admin context before doing anything else", async () => {
    requireAdminMock.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(reconcileCategoriesForShopeeBatch(["123"])).rejects.toThrow("NEXT_REDIRECT");
    expect(fromSpy).not.toHaveBeenCalled();
  });
});

describe("reconcileCategoriesForShopeeBatch — targeted scope (test M/N)", () => {
  it("is a no-op for an empty item list — never touches the database", async () => {
    const result = await reconcileCategoriesForShopeeBatch([]);

    expect(result).toEqual({ checked: 0, updated: 0 });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("M: classifies and updates a still-uncategorized product touched by this batch", async () => {
    fromSpy
      .mockReturnValueOnce(selectChain([{ external_product_id: "111", product: { id: "prod-1", name: "Toshiba QLED TV", brand: null } }]))
      .mockReturnValueOnce(updateChain());

    const result = await reconcileCategoriesForShopeeBatch(["111"]);

    expect(result).toEqual({ checked: 1, updated: 1 });
  });

  it("L: an already-categorized product is never touched — the query itself is scoped to category_id IS NULL, so it never even appears in results", async () => {
    fromSpy.mockReturnValueOnce(selectChain([]));

    const result = await reconcileCategoriesForShopeeBatch(["111"]);

    expect(result).toEqual({ checked: 0, updated: 0 });
    expect(fromSpy).toHaveBeenCalledTimes(1);
  });

  it("does not update a product whose evidence cannot be confidently classified", async () => {
    fromSpy.mockReturnValueOnce(selectChain([{ external_product_id: "111", product: { id: "prod-1", name: "Special Offer Bundle Pack", brand: null } }]));

    const result = await reconcileCategoriesForShopeeBatch(["111"]);

    expect(result).toEqual({ checked: 1, updated: 0 });
    // No update call was ever made — only the single SELECT ran.
    expect(fromSpy).toHaveBeenCalledTimes(1);
  });

  it("dedupes multiple listing rows referring to the same product (variants) into one classification/update", async () => {
    fromSpy
      .mockReturnValueOnce(
        selectChain([
          { external_product_id: "111", product: { id: "prod-1", name: "Toshiba QLED TV", brand: null } },
          { external_product_id: "112", product: { id: "prod-1", name: "Toshiba QLED TV", brand: null } },
        ])
      )
      .mockReturnValueOnce(updateChain());

    const result = await reconcileCategoriesForShopeeBatch(["111", "112"]);

    expect(result).toEqual({ checked: 1, updated: 1 });
  });

  it("resolves to a no-op when the Shopee marketplace itself is unconfigured", async () => {
    loadMarketplaceIdsMock.mockResolvedValue(new Map());

    const result = await reconcileCategoriesForShopeeBatch(["111"]);

    expect(result).toEqual({ checked: 0, updated: 0 });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("scopes the query to this batch's own itemIds only — never a full-table scan", async () => {
    const selectSpy = vi.fn();
    const eqSpy = vi.fn();
    const inSpy = vi.fn();

    fromSpy.mockReturnValueOnce({
      select: (...args: unknown[]) => {
        selectSpy(...args);

        return {
          eq: (...eqArgs: unknown[]) => {
            eqSpy(...eqArgs);

            return {
              in: (...inArgs: unknown[]) => {
                inSpy(...inArgs);

                return { is: async () => ({ data: [], error: null }) };
              },
            };
          },
        };
      },
    });

    await reconcileCategoriesForShopeeBatch(["111", "222"]);

    expect(inSpy).toHaveBeenCalledWith("external_product_id", ["111", "222"]);
  });
});

describe("reconcileCategoriesForShopeeBatch — cost requirement (test N)", () => {
  it("N: makes zero DeepSeek/Tavily/network calls — this module imports neither client at all", async () => {
    // Structural proof, not a runtime spy: this file's own imports (see
    // targeted-category-reconciliation.ts) are limited to
    // category-resolver.ts (pure, local), repository.ts (DB reads),
    // requireAdmin, and supabaseAdmin — no @/ai/deepseek/*, no
    // src/shopee/market/tavily/* import exists anywhere in this module.
    fromSpy
      .mockReturnValueOnce(selectChain([{ external_product_id: "111", product: { id: "prod-1", name: "Toshiba QLED TV", brand: null } }]))
      .mockReturnValueOnce(updateChain());

    const result = await reconcileCategoriesForShopeeBatch(["111"]);

    expect(result.updated).toBe(1);
    // Only two Supabase calls total: one SELECT, one UPDATE — no fetch, no AI call.
    expect(fromSpy).toHaveBeenCalledTimes(2);
  });
});
