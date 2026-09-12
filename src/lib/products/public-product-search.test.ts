import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase", () => ({ supabase: { from: fromSpy } }));

import { searchPublicProducts } from "./public-product-search";
import type { ProductSearchFilters } from "./types";

const BASE_FILTERS: ProductSearchFilters = { query: "senq", sort: "relevance", page: 1 };

/** Same duck-typed thenable builder convention as public-product-catalog.test.ts. */
function chain(rows: unknown[]) {
  const result = { data: rows, error: null };
  const builder: Record<string, unknown> = {};
  const methods = ["select", "eq", "in", "ilike", "order", "limit"];

  for (const method of methods) {
    builder[method] = vi.fn(() => builder);
  }

  builder.then = (...args: Parameters<PromiseLike<typeof result>["then"]>) => Promise.resolve(result).then(...args);

  return builder;
}

function productRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "product-1",
    slug: "senq-tv",
    name: "SenQ TV",
    brand: "SenQ",
    description: null,
    image_url: null,
    created_at: "2026-01-01T00:00:00Z",
    category: null,
    listings: [
      {
        id: "listing-1",
        external_variant_id: "default",
        title: "SenQ TV 55-inch",
        current_price: 1999,
        original_price: null,
        currency: "MYR",
        image_url: null,
        rating: null,
        review_count: null,
        stock_status: "in_stock",
        last_seen_at: "2026-09-01T00:00:00Z",
        marketplace: { name: "SenQ", slug: "senq" },
        merchant: { name: "SenQ" },
        deals: [],
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("searchPublicProducts — production incident regression (task Part F section 7/13D/13L)", () => {
  it("D/L: an empty query never touches the database and returns an empty, bounded result", async () => {
    const result = await searchPublicProducts({ query: "", sort: "relevance", page: 1 });

    expect(result).toEqual({ status: "ok", items: [], page: 1, pageSize: 24, total: 0, totalPages: 1 });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("F: the enrichment query bounds the nested `listings` embed PER PRODUCT — a candidate product with many merged listings can never explode this query's payload/scan", async () => {
    // Every discovery/enrichment call returns the same duck-typed builder —
    // this test only asserts the LAST (enrichment) query's own bounding
    // calls, matching public-product-catalog.test.ts's own convention.
    const enrichmentBuilder = chain([productRow()]);

    fromSpy.mockImplementation((table: string) => (table === "products" ? enrichmentBuilder : chain([])));

    await searchPublicProducts(BASE_FILTERS);

    expect(enrichmentBuilder.limit).toHaveBeenCalledWith(expect.any(Number), { referencedTable: "listings" });
    expect(enrichmentBuilder.order).toHaveBeenCalledWith("current_price", expect.objectContaining({ referencedTable: "listings" }));
  });

  it("K/L: search results still respect SEARCH_PAGE_SIZE pagination", async () => {
    const manyProducts = Array.from({ length: 30 }, (_, i) => productRow({ id: `product-${i}`, slug: `senq-tv-${i}` }));

    fromSpy.mockImplementation((table: string) => (table === "products" ? chain(manyProducts) : chain([])));

    const result = await searchPublicProducts(BASE_FILTERS);

    expect(result.status).toBe("ok");

    if (result.status === "ok") {
      expect(result.items.length).toBeLessThanOrEqual(24);
      expect(result.total).toBe(30);
    }
  });
});
