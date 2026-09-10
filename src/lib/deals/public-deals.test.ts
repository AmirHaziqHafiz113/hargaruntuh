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
          imageUrls: ["https://www.example.com/img.jpg"],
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

/**
 * A realistic row for a Shopee-sourced manual deal (management_source
 * 'manual', see src/shopee/deal-write.ts) — shaped exactly like a
 * web-crawl deal row from this query's point of view, since both live in
 * the same `deals` table and go through the same select. Proves task
 * items F/G/H: this query (which /deals AND /marketplace/[slug] both call)
 * is marketplace-agnostic, not hard-coded to Senheng/web-crawl sources.
 */
const SHOPEE_DEAL_ROW = {
  id: "deal-shopee-1",
  score: 85,
  reference_price: 519,
  savings_amount: 244.12,
  discount_percent: 47,
  detected_at: "2026-02-01T00:00:00Z",
  is_featured: false,
  listing: {
    id: "listing-shopee-1",
    title: "Razer Barracuda X",
    image_url: "https://cf.shopee.com.my/file/razer.jpg",
    current_price: 274.88,
    marketplace: { name: "Shopee", slug: "shopee" },
    merchant: { name: "Shopee Shop 123" },
    product: {
      id: "product-shopee-1",
      name: "Razer Barracuda X",
      slug: "razer-barracuda-x",
      image_url: null,
      category: { name: "Electronics", slug: "electronics" },
    },
  },
};

describe("getPublicDealsPage — marketplace filter is generic (task F/G/H)", () => {
  it("includes an active Shopee-sourced deal with no marketplace filter applied", async () => {
    fromSpy.mockReturnValue(chain([SHOPEE_DEAL_ROW], 1));

    const result = await getPublicDealsPage({ sort: "newest", page: 1 });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.deals).toHaveLength(1);
    expect(result.deals[0]).toMatchObject({ marketplaceSlug: "shopee", dealId: "deal-shopee-1" });
  });

  it("filters on listing.marketplace.slug when marketplaceSlug='shopee' is requested — the same generic filter /marketplace/shopee uses", async () => {
    const builder = chain([SHOPEE_DEAL_ROW], 1);
    fromSpy.mockReturnValue(builder);

    const result = await getPublicDealsPage({ sort: "newest", page: 1, marketplaceSlug: "shopee" });

    expect(builder.eq).toHaveBeenCalledWith("listing.marketplace.slug", "shopee");
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.deals[0].marketplaceSlug).toBe("shopee");
  });

  it("prefers the canonical product image over the listing's own image when both are present (deterministic image priority)", async () => {
    const rowWithBothImages = {
      ...SHOPEE_DEAL_ROW,
      listing: {
        ...SHOPEE_DEAL_ROW.listing,
        image_url: "https://cf.shopee.com.my/file/listing-photo.jpg",
        product: { ...SHOPEE_DEAL_ROW.listing.product, image_url: "https://cdn.example.my/canonical-photo.jpg" },
      },
    };
    fromSpy.mockReturnValue(chain([rowWithBothImages], 1));

    const result = await getPublicDealsPage({ sort: "newest", page: 1 });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.deals[0].imageUrls).toEqual([
      "https://cdn.example.my/canonical-photo.jpg",
      "https://cf.shopee.com.my/file/listing-photo.jpg",
    ]);
  });

  it("falls back to the listing's own image as the only candidate when the canonical product image is null (e.g. a Senheng row with no product-level image)", async () => {
    fromSpy.mockReturnValue(chain([WEBSITE_DEAL_ROW], 1));

    const result = await getPublicDealsPage({ sort: "newest", page: 1 });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.deals[0].imageUrls).toEqual(["https://www.example.com/img.jpg"]);
  });

  it("deduplicates when the product and listing images are the same URL (spec E)", async () => {
    const sameImageRow = {
      ...SHOPEE_DEAL_ROW,
      listing: {
        ...SHOPEE_DEAL_ROW.listing,
        image_url: "https://cf.shopee.com.my/file/same.jpg",
        product: { ...SHOPEE_DEAL_ROW.listing.product, image_url: "https://cf.shopee.com.my/file/same.jpg" },
      },
    };
    fromSpy.mockReturnValue(chain([sameImageRow], 1));

    const result = await getPublicDealsPage({ sort: "newest", page: 1 });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.deals[0].imageUrls).toEqual(["https://cf.shopee.com.my/file/same.jpg"]);
  });
});

describe("getTrendingDeals — up to 8 deals, Shopee and Senheng can coexist (task Part 2, spec G/H)", () => {
  it("returns up to 8 deals in score-descending order, mixing Shopee and Senheng rows with no marketplace exclusion", async () => {
    const rows = [
      { ...SHOPEE_DEAL_ROW, id: "deal-a", score: 91 },
      { ...WEBSITE_DEAL_ROW, id: "deal-b", score: 88 },
      { ...SHOPEE_DEAL_ROW, id: "deal-c", score: 85 },
      { ...WEBSITE_DEAL_ROW, id: "deal-d", score: 80 },
      { ...SHOPEE_DEAL_ROW, id: "deal-e", score: 75 },
      { ...WEBSITE_DEAL_ROW, id: "deal-f", score: 70 },
      { ...SHOPEE_DEAL_ROW, id: "deal-g", score: 65 },
      { ...WEBSITE_DEAL_ROW, id: "deal-h", score: 60 },
    ];
    const builder = chain(rows);
    fromSpy.mockReturnValue(builder);

    const result = await getTrendingDeals(8);

    expect(builder.limit).toHaveBeenCalledWith(8);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.deals).toHaveLength(8);
    // Order is exactly what the query returned (score-desc) — this function
    // never re-sorts or filters by marketplace.
    expect(result.deals.map((deal) => deal.dealId)).toEqual([
      "deal-a",
      "deal-b",
      "deal-c",
      "deal-d",
      "deal-e",
      "deal-f",
      "deal-g",
      "deal-h",
    ]);
    const marketplaces = new Set(result.deals.map((deal) => deal.marketplaceSlug));
    expect(marketplaces).toEqual(new Set(["shopee", "senheng"]));
  });
});

describe("getTrendingDeals — 4-day recency window (UX pass, section 3)", () => {
  it("D: applies a gte(detected_at, cutoff) filter — the query itself is scoped to the eligible pool", async () => {
    const builder = chain([WEBSITE_DEAL_ROW]);
    fromSpy.mockReturnValue(builder);

    const now = new Date("2026-09-11T12:00:00.000Z");

    await getTrendingDeals(6, now);

    // 4 days before 2026-09-11T12:00:00Z.
    expect(builder.gte).toHaveBeenCalledWith("detected_at", "2026-09-07T12:00:00.000Z");
  });

  it("E: trendingCutoffIso is exactly TRENDING_MAX_AGE_MS (4 days) before `now` — the inclusive boundary a deal detected EXACTLY 4 days ago must still pass (detected_at >= cutoff)", async () => {
    const { trendingCutoffIso, TRENDING_MAX_AGE_MS } = await import("./public-deals");

    expect(TRENDING_MAX_AGE_MS).toBe(4 * 24 * 60 * 60 * 1000);

    const now = new Date("2026-09-11T12:00:00.000Z");
    const cutoff = trendingCutoffIso(now);

    expect(cutoff).toBe("2026-09-07T12:00:00.000Z");
    // A deal detected EXACTLY at the cutoff instant satisfies `>=` — still eligible.
    expect(new Date(cutoff).getTime()).toBe(now.getTime() - TRENDING_MAX_AGE_MS);
  });

  it("F/G: score ranking (existing trending order) is still applied WITHIN the eligible pool — the gte filter narrows rows, order() still sorts by score desc", async () => {
    const builder = chain([WEBSITE_DEAL_ROW]);
    fromSpy.mockReturnValue(builder);

    await getTrendingDeals(6, new Date("2026-09-11T12:00:00.000Z"));

    expect(builder.order).toHaveBeenCalledWith("score", { ascending: false });
  });
});

describe("getBiggestPriceDrops / getLatestDeals — unaffected by the Trending 4-day rule (UX pass, section 3)", () => {
  it("G: getBiggestPriceDrops never applies a detected_at age filter — an old active deal remains eligible for Price Drops", async () => {
    const { getBiggestPriceDrops } = await import("./public-deals");
    const builder = chain([WEBSITE_DEAL_ROW]);

    fromSpy.mockReturnValue(builder);
    await getBiggestPriceDrops(6);

    expect(builder.gte).not.toHaveBeenCalled();
  });

  it("G: getLatestDeals never applies a detected_at age filter", async () => {
    const { getLatestDeals } = await import("./public-deals");
    const builder = chain([WEBSITE_DEAL_ROW]);

    fromSpy.mockReturnValue(builder);
    await getLatestDeals(8);

    expect(builder.gte).not.toHaveBeenCalled();
  });

  it("G: getPublicDealsPage (/deals, including ?sort=trending) never applies a detected_at age filter — old active deals remain visible there", async () => {
    const builder = chain([WEBSITE_DEAL_ROW]);

    fromSpy.mockReturnValue(builder);
    await getPublicDealsPage({ sort: "trending", page: 1 });

    expect(builder.gte).not.toHaveBeenCalled();
  });
});
