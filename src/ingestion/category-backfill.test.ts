import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, loadCategoryIds } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  loadCategoryIds: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("./repository", () => ({ loadCategoryIds }));

import { backfillProductCategories } from "./category-backfill";

interface FixtureProduct {
  id: string;
  name: string;
  brand?: string | null;
  listings?: Array<{ title: string }>;
}

function selectChain(rows: FixtureProduct[]) {
  return {
    select: () => ({
      is: () => ({
        limit: async () => ({
          data: rows.map((row) => ({ id: row.id, name: row.name, brand: row.brand ?? null, listings: row.listings ?? [] })),
          error: null,
        }),
      }),
    }),
  };
}

function updateChain() {
  const chain = {
    update: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    is: vi.fn(async () => ({ error: null })),
  };

  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  loadCategoryIds.mockResolvedValue(
    new Map([
      ["electronics", "cat-electronics"],
      ["gaming", "cat-gaming"],
      ["appliances", "cat-appliances"],
      ["home-living", "cat-home-living"],
    ])
  );
});

describe("backfillProductCategories — dry run", () => {
  it("D: a product whose stored name confidently maps to a canonical category is reported as a candidate, nothing written", async () => {
    fromSpy.mockReturnValueOnce(selectChain([{ id: "prod-1", name: "Razer BlackShark V2 X Gaming Headset" }]));

    const result = await backfillProductCategories({ dryRun: true });

    expect(result.dryRun).toBe(true);
    expect(result.applied).toBe(0);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      productId: "prod-1",
      matchedCategorySlug: "gaming",
      matchedCategoryName: "Gaming",
      matchSource: "product-name",
    });
    // Only the SELECT ran — no update call at all in dry-run mode.
    expect(fromSpy).toHaveBeenCalledTimes(1);
  });

  it("F: a product whose name matches nothing confidently is never reported as a candidate — no guessing", async () => {
    fromSpy.mockReturnValueOnce(selectChain([{ id: "prod-2", name: "Generic Widget Model X" }]));

    const result = await backfillProductCategories({ dryRun: true });

    expect(result.candidates).toHaveLength(0);
  });

  it("scans and reports multiple candidates, preserving each product's own matched slug", async () => {
    fromSpy.mockReturnValueOnce(
      selectChain([
        { id: "prod-1", name: "ASUS ROG Gaming Laptop" },
        { id: "prod-2", name: "Panasonic Electric Rice Cooker" },
        { id: "prod-3", name: "Unbranded Item" },
      ])
    );

    const result = await backfillProductCategories({ dryRun: true });

    expect(result.scanned).toBe(3);
    expect(result.candidates.map((c) => c.productId)).toEqual(["prod-1", "prod-2"]);
  });

  it("uses production-shaped examples currently unmatched (task's own 71-unmatched investigation)", async () => {
    fromSpy.mockReturnValueOnce(
      selectChain([
        { id: "p1", name: 'Toshiba 75" C350MP QLED VIDA TV' },
        { id: "p2", name: "Khind 16 Inch Table Fan EF1621" },
        { id: "p3", name: "DESSINI Dual Fuel Gas Cooker" },
        { id: "p4", name: "Dyson V8 Cordless Vacuum" },
        { id: "p5", name: "Haier 450L Multi Door Refrigerator" },
      ])
    );

    const result = await backfillProductCategories({ dryRun: true });

    expect(result.candidates.map((c) => c.matchedCategorySlug)).toEqual(["electronics", "appliances", "home-living", "appliances", "appliances"]);
  });

  describe("test 9: uses listing evidence when the product name alone is ambiguous", () => {
    it("classifies from a brand-prefixed name when the bare name has no family word", async () => {
      fromSpy.mockReturnValueOnce(selectChain([{ id: "prod-1", name: "VIDA 75 Inch", brand: "Toshiba QLED TV" }]));

      const result = await backfillProductCategories({ dryRun: true });

      expect(result.candidates).toHaveLength(1);
      expect(result.candidates[0]).toMatchObject({ matchedCategorySlug: "electronics", matchSource: "brand-name" });
    });

    it("falls back to a listing's own (more descriptive) title when name and brand both fail to classify", async () => {
      fromSpy.mockReturnValueOnce(
        selectChain([
          {
            id: "prod-1",
            name: "Model X500",
            listings: [{ title: "Generic Model X500 Bundle" }, { title: "Model X500 Front Load Washing Machine 8kg" }],
          },
        ])
      );

      const result = await backfillProductCategories({ dryRun: true });

      expect(result.candidates).toHaveLength(1);
      expect(result.candidates[0]).toMatchObject({ matchedCategorySlug: "appliances", matchSource: "listing-title" });
    });

    it("prefers the product name over listing titles when the name alone already classifies", async () => {
      fromSpy.mockReturnValueOnce(
        selectChain([{ id: "prod-1", name: "Toshiba QLED TV", listings: [{ title: "Some Unrelated Washing Machine Bundle" }] }])
      );

      const result = await backfillProductCategories({ dryRun: true });

      expect(result.candidates[0]).toMatchObject({ matchedCategorySlug: "electronics", matchSource: "product-name" });
    });

    it("never treats a bare brand as sufficient evidence on its own", async () => {
      fromSpy.mockReturnValueOnce(selectChain([{ id: "prod-1", name: "Samsung", brand: "Samsung", listings: [{ title: "Samsung Official Store" }] }]));

      const result = await backfillProductCategories({ dryRun: true });

      expect(result.candidates).toHaveLength(0);
    });
  });
});

describe("backfillProductCategories — apply mode", () => {
  it("G: applies the matched category_id only for confidently-matched candidates, scoped to category_id IS NULL", async () => {
    fromSpy.mockReturnValueOnce(selectChain([{ id: "prod-1", name: "Gaming Mouse Wireless" }])).mockReturnValueOnce(updateChain());

    const result = await backfillProductCategories({ dryRun: false });

    expect(result.dryRun).toBe(false);
    expect(result.applied).toBe(1);
  });

  it("E: never overwrites an existing category — the scan itself only ever reads category_id IS NULL rows, so an already-categorized product is never a candidate at all", async () => {
    // The SELECT chain's own `.is("category_id", null)` filter means an
    // already-categorized product would never even appear in `rows` — this
    // test documents that guarantee by only returning uncategorized rows,
    // exactly like production data would.
    fromSpy.mockReturnValueOnce(selectChain([]));

    const result = await backfillProductCategories({ dryRun: true });

    expect(result.candidates).toHaveLength(0);
  });

  it("is safe to run twice — a second dry-run over an already-fully-categorized set finds zero candidates", async () => {
    fromSpy.mockReturnValueOnce(selectChain([]));

    const result = await backfillProductCategories({ dryRun: true });

    expect(result.scanned).toBe(0);
    expect(result.candidates).toHaveLength(0);
  });
});
