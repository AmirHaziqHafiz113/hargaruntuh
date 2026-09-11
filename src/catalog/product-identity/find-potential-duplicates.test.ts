import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { findPotentialDuplicateProducts } from "./find-potential-duplicates";

function productsChain(rows: Array<{ id: string; name: string; brand: string | null }>) {
  return { select: () => ({ neq: () => ({ limit: async () => ({ data: rows, error: null }) }) }) };
}

function listingsCountChain(counts: Array<{ product_id: string }>) {
  return { select: () => ({ in: async () => ({ data: counts, error: null }) }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("findPotentialDuplicateProducts (task section 13)", () => {
  it("S: never writes to the database — a pure read-only scan", () => {
    const source = readFileSync(join(__dirname, "find-potential-duplicates.ts"), "utf8");

    expect(source).not.toMatch(/\.insert\(/);
    expect(source).not.toMatch(/\.update\(/);
    expect(source).not.toMatch(/\.delete\(/);
  });

  it("finds a same-brand, same-model pair as a HIGH confidence candidate", async () => {
    fromSpy
      .mockReturnValueOnce(
        productsChain([
          { id: "p1", name: "HAIER 20KG Top Load Washer HWM200-316S6", brand: null },
          { id: "p2", name: "Haier 20kg Top Load Washer HWM200-316S6", brand: null },
        ])
      )
      .mockReturnValueOnce(listingsCountChain([{ product_id: "p1" }, { product_id: "p2" }, { product_id: "p2" }]));

    const pairs = await findPotentialDuplicateProducts();

    expect(pairs).toHaveLength(1);
    expect(pairs[0].confidence).toBe("HIGH");
    expect(pairs[0].productA.listingCount + pairs[0].productB.listingCount).toBe(3);
  });

  it("F: does not surface a 55-inch vs 65-inch pair as a duplicate candidate", async () => {
    // attachListingCounts short-circuits (no `.from("listings")` call) when
    // zero pairs are found, so only the products select is queued here.
    fromSpy.mockReturnValueOnce(
      productsChain([
        { id: "p1", name: 'Samsung 55" QLED TV Model-X', brand: "samsung" },
        { id: "p2", name: 'Samsung 65" QLED TV Model-X', brand: "samsung" },
      ])
    );

    const pairs = await findPotentialDuplicateProducts();

    expect(pairs).toHaveLength(0);
  });

  it("groups candidates into brand buckets before comparing — never a cross-brand pairwise scan", async () => {
    fromSpy.mockReturnValueOnce(
      productsChain([
        { id: "p1", name: "Razer Barracuda X", brand: "razer" },
        { id: "p2", name: "Logitech G Pro X", brand: "logitech" },
      ])
    );

    const pairs = await findPotentialDuplicateProducts();

    expect(pairs).toHaveLength(0);
  });
});
