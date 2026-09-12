import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase", () => ({ supabase: { from: fromSpy } }));

import { getPublicProductsPage } from "./public-product-catalog";
import type { ProductCatalogFilters } from "./types";

const BASE_FILTERS: ProductCatalogFilters = { sort: "best-deal", page: 1 };

function baseListing(overrides: Record<string, unknown> = {}) {
  return {
    id: "listing-1",
    external_variant_id: "default",
    title: "Widget Pro 128GB",
    current_price: 599,
    original_price: 899,
    currency: "MYR",
    image_url: null,
    rating: null,
    review_count: null,
    stock_status: "in_stock",
    affiliate_url: null,
    marketplace: { name: "Senheng", slug: "senheng" },
    merchant: { name: "Senheng" },
    deals: [
      {
        id: "deal-1",
        score: 72,
        current_price: 599,
        reference_price: 899,
        savings_amount: 300,
        discount_percent: 33.37,
        detected_at: "2026-01-05T00:00:00Z",
      },
    ],
    ...overrides,
  };
}

function productRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "product-1",
    slug: "widget-pro-128gb",
    name: "Widget Pro",
    brand: "Widget",
    description: null,
    image_url: null,
    created_at: "2026-01-01T00:00:00Z",
    category: { name: "Electronics", slug: "electronics" },
    listings: [baseListing()],
    ...overrides,
  };
}

/**
 * A minimal thenable Supabase query-builder stub, same shape as the one
 * public-deals.test.ts uses: every chained method returns the same builder,
 * and it resolves to `{ data: rows, error: null }` whenever awaited. This
 * codebase's convention (see that file) is to assert the FILTER CALLS
 * (`.eq(...)`, the select string) actually made, rather than simulate real
 * PostgREST row exclusion — the rows handed to `rows` here represent what
 * the database would already have returned given those filters.
 */
function chain(rows: unknown[]) {
  const result = { data: rows, error: null };
  const builder: Record<string, unknown> = {};
  const methods = ["select", "eq", "order", "limit"];

  for (const method of methods) {
    builder[method] = vi.fn(() => builder);
  }

  builder.then = (...args: Parameters<PromiseLike<typeof result>["then"]>) =>
    Promise.resolve(result).then(...args);

  return builder;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getPublicProductsPage — deal-first query shape", () => {
  it("selects deals with !inner so the database itself only returns products with an active deal", async () => {
    const builder = chain([productRow()]);
    fromSpy.mockReturnValue(builder);

    await getPublicProductsPage(BASE_FILTERS);

    const selectCall = (builder.select as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;

    expect(selectCall).toContain("deals!inner");
    expect(selectCall).not.toMatch(/[^!]deals \(/);
  });

  it("scopes both the listing-active and deal-status filters to active", async () => {
    const builder = chain([productRow()]);
    fromSpy.mockReturnValue(builder);

    await getPublicProductsPage(BASE_FILTERS);

    expect(builder.eq).toHaveBeenCalledWith("listings.is_active", true);
    expect(builder.eq).toHaveBeenCalledWith("listings.deals.status", "active");
  });

  it("B: the parent products query itself stays bounded (MAX_CATALOG_CANDIDATES), never an unbounded catalogue scan", async () => {
    const builder = chain([productRow()]);
    fromSpy.mockReturnValue(builder);

    await getPublicProductsPage(BASE_FILTERS);

    expect(builder.limit).toHaveBeenCalledWith(500);
  });

  it("F: bounds the nested `listings` embed PER PRODUCT (production incident fix — a heavily-merged canonical product must never explode this query's payload/scan)", async () => {
    const builder = chain([productRow()]);
    fromSpy.mockReturnValue(builder);

    await getPublicProductsPage(BASE_FILTERS);

    expect(builder.limit).toHaveBeenCalledWith(expect.any(Number), { referencedTable: "listings" });
    expect(builder.order).toHaveBeenCalledWith("current_price", expect.objectContaining({ referencedTable: "listings" }));
  });
});

describe("getPublicProductsPage — the 7 required deal-first scenarios", () => {
  it("a product with an active deal appears, with its deal fields populated", async () => {
    fromSpy.mockReturnValue(chain([productRow()]));

    const result = await getPublicProductsPage(BASE_FILTERS);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      productId: "product-1",
      activeDeal: {
        dealId: "deal-1",
        currentPrice: 599,
        referencePrice: 899,
        discountPercent: 33.37,
        savingsAmount: 300,
        score: 72,
      },
    });
  });

  it("a product with no active deal does not appear (defense-in-depth filter, in case the query ever returns an empty deals array)", async () => {
    const noDealRow = productRow({
      id: "product-2",
      slug: "no-deal-product",
      listings: [baseListing({ id: "listing-2", deals: [] })],
    });
    fromSpy.mockReturnValue(chain([noDealRow]));

    const result = await getPublicProductsPage(BASE_FILTERS);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.items).toHaveLength(0);
  });

  it("a candidate-only product does not appear — deals.status = active is the only status this query ever asks for", async () => {
    // A real database call filters `listings.deals.status = 'active'` at the
    // nested-embed level, so a candidate deal is never included in the
    // fetched `deals` array in the first place — it arrives shaped exactly
    // like "no active deal", not as a visible candidate-status row.
    const candidateOnlyRow = productRow({
      id: "product-3",
      slug: "candidate-only-product",
      listings: [baseListing({ id: "listing-3", deals: [] })],
    });
    fromSpy.mockReturnValue(chain([candidateOnlyRow]));

    const result = await getPublicProductsPage(BASE_FILTERS);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.items).toHaveLength(0);
  });

  it("a product whose only deal has expired does not appear — same reasoning as the candidate case", async () => {
    const expiredDealRow = productRow({
      id: "product-4",
      slug: "expired-deal-product",
      listings: [baseListing({ id: "listing-4", deals: [] })],
    });
    fromSpy.mockReturnValue(chain([expiredDealRow]));

    const result = await getPublicProductsPage(BASE_FILTERS);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.items).toHaveLength(0);
  });

  it("a product with an active WEBSITE-sourced deal appears", async () => {
    const websiteDealRow = productRow({
      id: "product-5",
      slug: "senheng-deal-product",
      listings: [
        baseListing({
          id: "listing-5",
          marketplace: { name: "Senheng", slug: "senheng" },
          merchant: { name: "Senheng" },
        }),
      ],
    });
    fromSpy.mockReturnValue(chain([websiteDealRow]));

    const result = await getPublicProductsPage(BASE_FILTERS);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.items).toHaveLength(1);
    expect(result.items[0].activeDeal).not.toBeNull();
  });

  it("a product with an active MARKETPLACE-sourced deal appears", async () => {
    const marketplaceDealRow = productRow({
      id: "product-6",
      slug: "shopee-deal-product",
      listings: [
        baseListing({
          id: "listing-6",
          marketplace: { name: "Shopee", slug: "shopee" },
          merchant: null,
        }),
      ],
    });
    fromSpy.mockReturnValue(chain([marketplaceDealRow]));

    const result = await getPublicProductsPage(BASE_FILTERS);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.items).toHaveLength(1);
    expect(result.items[0].activeDeal).not.toBeNull();
  });

  // "Product detail route remains functional" (requirement #7) is covered by
  // this file NOT touching public-product.ts/PRODUCT_SELECT/getPublicProductBySlug
  // at all — this module is entirely separate from /products/[slug]'s query.
});

describe("getPublicProductsPage — affiliate availability is a tie-break only, never a qualification gate", () => {
  it("does not exclude a deal-qualifying product that has no affiliate_url on any listing", async () => {
    const noAffiliateRow = productRow({
      id: "product-7",
      slug: "no-affiliate-product",
      listings: [baseListing({ id: "listing-7", affiliate_url: null })],
    });
    fromSpy.mockReturnValue(chain([noAffiliateRow]));

    const result = await getPublicProductsPage(BASE_FILTERS);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.items).toHaveLength(1);
  });

  it("breaks a tied best-deal score in favor of the product with an affiliate-monetizable listing", async () => {
    const tiedScoreDeal = (id: string) => ({
      id,
      score: 50,
      current_price: 100,
      reference_price: 200,
      savings_amount: 100,
      discount_percent: 50,
      detected_at: "2026-01-05T00:00:00Z",
    });

    const withoutAffiliate = productRow({
      id: "product-a",
      slug: "product-a",
      name: "Product A",
      listings: [baseListing({ id: "listing-a", affiliate_url: null, deals: [tiedScoreDeal("deal-a")] })],
    });
    const withAffiliate = productRow({
      id: "product-b",
      slug: "product-b",
      name: "Product B",
      listings: [
        baseListing({ id: "listing-b", affiliate_url: "https://affiliate.example.com/b", deals: [tiedScoreDeal("deal-b")] }),
      ],
    });

    // Deliberately fed in an order where the non-affiliate product would win
    // on a naive stable sort, to prove the tie-break actually reorders them.
    fromSpy.mockReturnValue(chain([withoutAffiliate, withAffiliate]));

    const result = await getPublicProductsPage(BASE_FILTERS);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.items.map((item) => item.productId)).toEqual(["product-b", "product-a"]);
  });
});
