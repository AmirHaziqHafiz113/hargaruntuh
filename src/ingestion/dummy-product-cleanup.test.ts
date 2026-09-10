import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { identifyDummyProducts, runDummyProductCleanup } from "./dummy-product-cleanup";

interface FixtureProductRow {
  id: string;
  name: string;
  slug: string | null;
  listings?: Array<{ external_product_id: string; product_url: string }>;
}

function selectChain(rows: FixtureProductRow[]) {
  return {
    select: () => ({
      in: () => ({
        limit: async () => ({
          data: rows.map((row) => ({ id: row.id, name: row.name, slug: row.slug, listings: row.listings ?? [] })),
          error: null,
        }),
      }),
    }),
  };
}

function updateChain(archivedIds: Set<string>) {
  return {
    update: () => ({
      eq: (_column: string, id: string) => ({
        in: () => ({
          select: async () => ({
            data: archivedIds.has(id) ? [{ id }] : [],
            error: null,
          }),
        }),
      }),
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("identifyDummyProducts / runDummyProductCleanup — dry run identification", () => {
  it("A: a product whose every listing carries the fixture external_product_id prefix is identified as dummy", async () => {
    fromSpy.mockReturnValueOnce(
      selectChain([
        {
          id: "prod-fixture-1",
          name: "Aureus Sonic Air Wireless Earbuds",
          slug: "aureus-sonic-air-wireless-earbuds",
          listings: [{ external_product_id: "fixture-earbuds-001", product_url: "https://example.com/fixture/shopee/earbuds-001" }],
        },
      ])
    );

    const { candidates } = await identifyDummyProducts();

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      productId: "prod-fixture-1",
      reasons: ["fixture_listing_data"],
      matchedListingExternalIds: ["fixture-earbuds-001"],
    });
  });

  it("A: the exact dev-test-ingestion leftover slug/name is identified as dummy even with no listings", async () => {
    fromSpy.mockReturnValueOnce(
      selectChain([{ id: "prod-dev-test", name: "Cheapskit Development Test Product", slug: "cheapskit-dev-test-product", listings: [] }])
    );

    const { candidates } = await identifyDummyProducts();

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ productId: "prod-dev-test", reasons: ["dev_test_ingestion_leftover"] });
  });

  it("B: a real product (non-fixture listings, ordinary name) is never identified", async () => {
    fromSpy.mockReturnValueOnce(
      selectChain([
        {
          id: "prod-real-1",
          name: "Razer BlackShark V2 X Gaming Headset",
          slug: "razer-blackshark-v2-x",
          listings: [{ external_product_id: "12345678", product_url: "https://shopee.com.my/product/1/12345678" }],
        },
      ])
    );

    const { candidates } = await identifyDummyProducts();

    expect(candidates).toHaveLength(0);
  });

  it("B: a real product is NEVER identified merely for sharing ONE listing with a fixture-looking id — every listing must match", async () => {
    fromSpy.mockReturnValueOnce(
      selectChain([
        {
          id: "prod-mixed",
          name: "Some Real Product",
          slug: "some-real-product",
          listings: [
            { external_product_id: "fixture-oops", product_url: "https://example.com/fixture/x" },
            { external_product_id: "998877", product_url: "https://shopee.com.my/product/1/998877" },
          ],
        },
      ])
    );

    const { candidates } = await identifyDummyProducts();

    expect(candidates).toHaveLength(0);
  });

  it("B: a product with zero listings and an ordinary name/slug is never identified", async () => {
    fromSpy.mockReturnValueOnce(selectChain([{ id: "prod-empty", name: "Some Real Product", slug: "some-real-product", listings: [] }]));

    const { candidates } = await identifyDummyProducts();

    expect(candidates).toHaveLength(0);
  });

  it("only scans active/hidden products — the query itself excludes already-archived rows", async () => {
    const chain = selectChain([]);
    const inSpy = vi.fn(() => chain.select().in());

    fromSpy.mockReturnValueOnce({ select: () => ({ in: inSpy }) });

    await identifyDummyProducts();

    expect(inSpy).toHaveBeenCalledWith("status", ["active", "hidden"]);
  });
});

describe("runDummyProductCleanup — dry run vs apply", () => {
  it("C: dry run performs zero writes — only the SELECT scan runs, never an UPDATE", async () => {
    fromSpy.mockReturnValueOnce(
      selectChain([
        {
          id: "prod-fixture-1",
          name: "Aureus Sonic Air Wireless Earbuds",
          slug: "aureus-sonic-air-wireless-earbuds",
          listings: [{ external_product_id: "fixture-earbuds-001", product_url: "https://example.com/fixture/shopee/earbuds-001" }],
        },
      ])
    );

    const result = await runDummyProductCleanup({ dryRun: true });

    expect(result.dryRun).toBe(true);
    expect(result.applied).toBe(0);
    expect(result.candidates).toHaveLength(1);
    // Exactly one `from()` call for the whole dry run — the SELECT scan only.
    expect(fromSpy).toHaveBeenCalledTimes(1);
  });

  it("D: apply archives exactly the identified fixture product via products.status = 'archived'", async () => {
    fromSpy
      .mockReturnValueOnce(
        selectChain([
          {
            id: "prod-fixture-1",
            name: "Aureus Sonic Air Wireless Earbuds",
            slug: "aureus-sonic-air-wireless-earbuds",
            listings: [{ external_product_id: "fixture-earbuds-001", product_url: "https://example.com/fixture/shopee/earbuds-001" }],
          },
        ])
      )
      .mockReturnValueOnce(updateChain(new Set(["prod-fixture-1"])));

    const result = await runDummyProductCleanup({ dryRun: false });

    expect(result.applied).toBe(1);
    expect(result.skipped).toBe(0);
    expect(result.candidates).toHaveLength(1);
  });

  it("a candidate whose status already changed before the write (guard mismatch) is counted as skipped, never applied", async () => {
    fromSpy
      .mockReturnValueOnce(
        selectChain([
          {
            id: "prod-fixture-1",
            name: "Aureus Sonic Air Wireless Earbuds",
            slug: "aureus-sonic-air-wireless-earbuds",
            listings: [{ external_product_id: "fixture-earbuds-001", product_url: "https://example.com/fixture/shopee/earbuds-001" }],
          },
        ])
      )
      .mockReturnValueOnce(updateChain(new Set())); // guard matched zero rows

    const result = await runDummyProductCleanup({ dryRun: false });

    expect(result.applied).toBe(0);
    expect(result.skipped).toBe(1);
  });

  it("E: apply never touches listings, deals, price_history, or any other table — only ever calls from(\"products\")", async () => {
    fromSpy
      .mockReturnValueOnce(
        selectChain([
          {
            id: "prod-fixture-1",
            name: "Aureus Sonic Air Wireless Earbuds",
            slug: "aureus-sonic-air-wireless-earbuds",
            listings: [{ external_product_id: "fixture-earbuds-001", product_url: "https://example.com/fixture/shopee/earbuds-001" }],
          },
        ])
      )
      .mockReturnValueOnce(updateChain(new Set(["prod-fixture-1"])));

    await runDummyProductCleanup({ dryRun: false });

    // Exactly 2 calls total: the SELECT scan + the ONE products UPDATE for
    // the single identified candidate — every call is against "products",
    // never listings/deals/price_history/affiliate_clicks/social tables.
    expect(fromSpy).toHaveBeenCalledTimes(2);
    expect(fromSpy).toHaveBeenNthCalledWith(1, "products");
    expect(fromSpy).toHaveBeenNthCalledWith(2, "products");
  });
});
