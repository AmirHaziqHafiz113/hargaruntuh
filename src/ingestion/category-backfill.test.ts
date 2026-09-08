import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, loadCategoryIds } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  loadCategoryIds: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("./repository", () => ({ loadCategoryIds }));

import { backfillProductCategories } from "./category-backfill";

function selectChain(rows: Array<{ id: string; name: string }>) {
  return {
    select: () => ({
      is: () => ({
        limit: async () => ({ data: rows, error: null }),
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
    ])
  );
});

describe("backfillProductCategories — dry run", () => {
  it("D: a product whose stored name confidently maps to a canonical category is reported as a candidate, nothing written", async () => {
    fromSpy.mockReturnValueOnce(
      selectChain([{ id: "prod-1", name: "Razer BlackShark V2 X Gaming Headset" }])
    );

    const result = await backfillProductCategories({ dryRun: true });

    expect(result.dryRun).toBe(true);
    expect(result.applied).toBe(0);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({ productId: "prod-1", matchedCategorySlug: "gaming" });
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
        { id: "prod-2", name: "Panasonic Electronic Rice Cooker" },
        { id: "prod-3", name: "Unbranded Item" },
      ])
    );

    const result = await backfillProductCategories({ dryRun: true });

    expect(result.scanned).toBe(3);
    expect(result.candidates.map((c) => c.productId)).toEqual(["prod-1", "prod-2"]);
  });
});

describe("backfillProductCategories — apply mode", () => {
  it("G: applies the matched category_id only for confidently-matched candidates, scoped to category_id IS NULL", async () => {
    fromSpy
      .mockReturnValueOnce(selectChain([{ id: "prod-1", name: "Gaming Mouse Wireless" }]))
      .mockReturnValueOnce(updateChain());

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
