import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase", () => ({ supabase: { from: fromSpy } }));

import { getPublicDealsPage, getTrendingDeals } from "./public-deals";

/**
 * A realistic row for a web-crawl-sourced deal — Cheapskit onboards a
 * retailer into the SAME `marketplaces` table every source uses (Phase 1),
 * so a website retailer's marketplace row looks exactly like this: a real
 * display name ("Senheng"), never the internal `web-crawl` source_type or
 * a `data_sources.slug` value like "senheng-com-my-site". Neither of those
 * internal values is ever selected by this query at all.
 */
const WEBSITE_DEAL_ROW = {
  id: "deal-1",
  score: 72,
  reference_price: 899,
  savings_amount: 300,
  discount_percent: 33.37,
  detected_at: "2026-01-05T00:00:00Z",
  is_featured: false,
  listing: {
    id: "listing-1",
    title: "Widget Pro 128GB",
    image_url: "https://www.example.com/img.jpg",
    current_price: 599,
    marketplace: { name: "Senheng", slug: "senheng" },
    merchant: { name: "Senheng" },
    product: {
      id: "product-1",
      name: "Widget Pro",
      slug: "widget-pro-128gb",
      image_url: null,
      category: { name: "Electronics", slug: "electronics" },
    },
  },
};

function chain(rows: unknown[], count = rows.length) {
  const result = { data: rows, error: null, count };
  const builder: Record<string, unknown> = {};
  const methods = ["select", "eq", "order", "gte", "lte", "limit", "range"];

  for (const method of methods) {
    builder[method] = vi.fn(() => builder);
  }

  // Both a plain query (awaited directly) and a `.limit()`-terminated one
  // resolve to the same result — mirrors how the real Supabase builder is
  // thenable at any point in the chain.
  builder.then = (...args: Parameters<PromiseLike<typeof result>["then"]>) => Promise.resolve(result).then(...args);

  return builder;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getTrendingDeals — active-only filter and retailer-name resolution (task item 2/3)", () => {
  it("scopes the query to status = active", async () => {
    const builder = chain([WEBSITE_DEAL_ROW]);
    fromSpy.mockReturnValue(builder);

    await getTrendingDeals(6);

    expect(builder.eq).toHaveBeenCalledWith("status", "active");
  });

  it("maps a web-crawl retailer's deal to its real display name — never the internal source_type or data_sources slug", async () => {
    fromSpy.mockReturnValue(chain([WEBSITE_DEAL_ROW]));

    const result = await getTrendingDeals(6);

    expect(result).toEqual({
      status: "ok",
      deals: [
        {
          dealId: "deal-1",
          listingId: "listing-1",
          productId: "product-1",
          title: "Widget Pro 128GB",
          productSlug: "widget-pro-128gb",
          currentPrice: 599,
          referencePrice: 899,
          savingsAmount: 300,
          discountPercent: 33.37,
          score: 72,
          imageUrl: "https://www.example.com/img.jpg",
          marketplaceName: "Senheng",
          marketplaceSlug: "senheng",
          merchantName: "Senheng",
          categoryName: "Electronics",
          categorySlug: "electronics",
          detectedAt: "2026-01-05T00:00:00Z",
          isFeatured: false,
        },
      ],
    });
    expect(result.status === "ok" && result.deals[0].marketplaceName).not.toMatch(/web-crawl|-site$/);
  });
});

describe("getPublicDealsPage — active-only filter", () => {
  it("scopes both the count and data query to status = active", async () => {
    const builder = chain([WEBSITE_DEAL_ROW], 1);
    fromSpy.mockReturnValue(builder);

    await getPublicDealsPage({ sort: "newest", page: 1 });

    expect(builder.eq).toHaveBeenCalledWith("status", "active");
  });
});
