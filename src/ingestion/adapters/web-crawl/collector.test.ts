import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getDiscoveredPagesMock, fromSpy } = vi.hoisted(() => ({ getDiscoveredPagesMock: vi.fn(), fromSpy: vi.fn() }));

vi.mock("./discovery/repository", () => ({ getDiscoveredPages: getDiscoveredPagesMock }));
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

/** No known active/candidate deals for this marketplace — the default, matching every test that doesn't care about deal-first priority. */
function mockNoKnownDeals() {
  fromSpy.mockReturnValue({
    select: () => ({ in: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }),
  });
}

import { collectProductPageChunk, collectProductPreview } from "./collector";
import {
  GENERIC_OUT_OF_STOCK_NO_PRICE_HTML,
  JSON_LD_PRODUCT_HTML,
  TRULY_NO_TITLE_HTML,
} from "./test-fixtures";

const TARGET = {
  dataSourceId: "source-1",
  hostname: "www.example.com",
  marketplaceSlug: "example-retailer",
  merchantName: "Example Retailer",
  externalMerchantId: "example-retailer",
};

function discoveredPage(
  id: string,
  url: string,
  overrides: { pageType?: "product" | "unknown"; discoveredFrom?: string | null } = {}
) {
  return {
    id,
    url,
    normalizedUrl: url,
    pageType: overrides.pageType ?? "product",
    pageTypeConfidence: overrides.pageType === "unknown" ? 0 : 0.8,
    pageTypeReason: "x",
    discoveryStatus: "discovered" as const,
    discoveryMethod: "sitemap" as const,
    discoveredFrom: overrides.discoveredFrom ?? null,
    robotsAllowed: true,
    firstDiscoveredAt: "2026-01-01T00:00:00.000Z",
    lastDiscoveredAt: "2026-01-01T00:00:00.000Z",
    lastCheckedAt: null,
    nextCheckAt: null,
  };
}

function mockRepository(pages: { product: ReturnType<typeof discoveredPage>[]; unknown: ReturnType<typeof discoveredPage>[] }) {
  getDiscoveredPagesMock.mockImplementation(
    async (params: { pageType?: string; discoveredFromContains?: string; pageSize: number }) => {
      if (params.pageType === "product") {
        return { status: "ok", pages: pages.product.slice(0, params.pageSize), total: pages.product.length };
      }

      let unknownPages = pages.unknown;

      if (params.discoveredFromContains) {
        const needle = params.discoveredFromContains.toLowerCase();

        unknownPages = unknownPages.filter((page) => (page.discoveredFrom ?? "").toLowerCase().includes(needle));
      }

      return { status: "ok", pages: unknownPages.slice(0, params.pageSize), total: unknownPages.length };
    }
  );
}

function htmlResponse(body: string): Response {
  return new Response(body, { status: 200, headers: { "content-type": "text/html" } });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockNoKnownDeals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("collectProductPreview — page eligibility", () => {
  it("only queries discovered_pages for page_type: 'product' and discovery_status: 'discovered'", async () => {
    mockRepository({ product: [], unknown: [] });
    vi.stubGlobal("fetch", vi.fn());

    await collectProductPreview(TARGET, 10);

    expect(getDiscoveredPagesMock).toHaveBeenCalledWith(
      expect.objectContaining({ dataSourceId: "source-1", pageType: "product", discoveryStatus: "discovered" })
    );
  });
});

describe("collectProductPreview — bounded batch", () => {
  it("honors the caller-supplied limit exactly, up to the absolute batch ceiling", async () => {
    mockRepository({ product: [], unknown: [] });
    vi.stubGlobal("fetch", vi.fn());

    await collectProductPreview(TARGET, 10);

    expect(getDiscoveredPagesMock).toHaveBeenCalledWith(expect.objectContaining({ pageSize: 10 }));
  });

  it("returns totalEligiblePages from the repository count, independent of how many were actually fetched", async () => {
    mockRepository({ product: [discoveredPage("p1", "https://www.example.com/product/1")], unknown: [] });
    getDiscoveredPagesMock.mockImplementation(async (params: { pageType?: string; pageSize: number }) =>
      params.pageType === "product"
        ? { status: "ok", pages: [discoveredPage("p1", "https://www.example.com/product/1")].slice(0, params.pageSize), total: 47 }
        : { status: "ok", pages: [], total: 0 }
    );
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));

    const result = await collectProductPreview(TARGET, 1);

    expect(result.totalEligiblePages).toBe(47);
  });

  it("honors a caller-supplied limit larger than the interactive preview default (e.g. a monitoring run), still bounded", async () => {
    mockRepository({ product: [], unknown: [] });
    vi.stubGlobal("fetch", vi.fn());

    await collectProductPreview(TARGET, 50);

    expect(getDiscoveredPagesMock).toHaveBeenCalledWith(expect.objectContaining({ pageType: "product", pageSize: 50 }));
  });

  it("never exceeds the absolute batch ceiling regardless of how large a caller requests", async () => {
    mockRepository({ product: [], unknown: [] });
    vi.stubGlobal("fetch", vi.fn());

    await collectProductPreview(TARGET, 100000);

    const productCall = getDiscoveredPagesMock.mock.calls.find((call) => call[0].pageType === "product");

    expect(productCall?.[0].pageSize).toBeLessThanOrEqual(100);
  });
});

describe("collectProductPreview — fetch safety reused", () => {
  it("never fetches an out-of-scope URL, even if the repository somehow returned one", async () => {
    const fetchSpy = vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML));

    vi.stubGlobal("fetch", fetchSpy);
    mockRepository({ product: [discoveredPage("p1", "https://malicious.example/product/1")], unknown: [] });

    const result = await collectProductPreview(TARGET, 10);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.items[0].status).toBe("fetch_failed");
  });

  it("respects a shared request budget across the batch", async () => {
    const fetchSpy = vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML));

    vi.stubGlobal("fetch", fetchSpy);
    mockRepository({
      product: [
        discoveredPage("p1", "https://www.example.com/product/1"),
        discoveredPage("p2", "https://www.example.com/product/2"),
        discoveredPage("p3", "https://www.example.com/product/3"),
      ],
      unknown: [],
    });

    await collectProductPreview(TARGET, 3);

    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
});

describe("collectProductPreview — individual failure isolation", () => {
  it("isolates one page's fetch failure without affecting the others in the batch", async () => {
    let call = 0;
    const fetchSpy = vi.fn(async () => {
      call += 1;

      if (call === 1) {
        return new Response("server error", { status: 500 });
      }

      return htmlResponse(JSON_LD_PRODUCT_HTML);
    });

    vi.stubGlobal("fetch", fetchSpy);
    mockRepository({
      product: [
        discoveredPage("p1", "https://www.example.com/product/broken"),
        discoveredPage("p2", "https://www.example.com/product/ok"),
      ],
      unknown: [],
    });

    const result = await collectProductPreview(TARGET, 10);

    expect(result.items).toHaveLength(2);
    expect(result.items[0].status).toBe("fetch_failed");
    expect(result.items[1].status).toBe("ok");
  });

  it("isolates one page with no product evidence without affecting the others", async () => {
    let call = 0;
    const fetchSpy = vi.fn(async () => {
      call += 1;

      return htmlResponse(call === 1 ? TRULY_NO_TITLE_HTML : JSON_LD_PRODUCT_HTML);
    });

    vi.stubGlobal("fetch", fetchSpy);
    mockRepository({
      product: [
        discoveredPage("p1", "https://www.example.com/product/not-really"),
        discoveredPage("p2", "https://www.example.com/product/ok"),
      ],
      unknown: [],
    });

    const result = await collectProductPreview(TARGET, 10);

    expect(result.items[0].status).toBe("extraction_failed");
    expect(result.items[0].listing).toBeNull();
    expect(result.items[1].status).toBe("ok");
    expect(result.items[1].listing).not.toBeNull();
  });

  it("produces a valid NormalizedListing-backed item for a well-formed page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));
    mockRepository({ product: [discoveredPage("p1", "https://www.example.com/product/wireless-mouse")], unknown: [] });

    const result = await collectProductPreview(TARGET, 10);

    expect(result.items[0].status).toBe("ok");
    expect(result.items[0].listing?.title).toBe("Wireless Mouse");
    expect(result.items[0].listing?.currentPrice).toBe(99);
    expect(result.items[0].ingestionReady).toBe(true);
  });
});

describe("collectProductPreview — monitored (confirmed product, no observable price) — task item 17", () => {
  it("reports a confirmed out-of-stock product as 'monitored', never as a failure, and never produces a listing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(GENERIC_OUT_OF_STOCK_NO_PRICE_HTML)));
    mockRepository({ product: [discoveredPage("p1", "https://www.example.com/product/portable-charger")], unknown: [] });

    const result = await collectProductPreview(TARGET, 10);

    expect(result.items[0].status).toBe("monitored");
    expect(result.items[0].productOutcome).toBe("confirmed_product");
    expect(result.items[0].priceObservable).toBe(false);
    expect(result.items[0].listing).toBeNull();
    expect(result.items[0].ingestionReady).toBe(false);
  });
});

describe("collectProductPreview — tiered candidate selection", () => {
  it("prioritizes strong product candidates and never fetches unknown pages when product candidates already fill the batch", async () => {
    const fetchSpy = vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML));

    vi.stubGlobal("fetch", fetchSpy);
    mockRepository({
      product: [discoveredPage("p1", "https://www.example.com/product/1"), discoveredPage("p2", "https://www.example.com/product/2")],
      unknown: [discoveredPage("u1", "https://www.example.com/hot-deals/", { pageType: "unknown" })],
    });

    const result = await collectProductPreview(TARGET, 2);

    expect(result.items).toHaveLength(2);
    expect(result.items.every((item) => item.discoveryPageType === "product")).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalledWith("https://www.example.com/hot-deals/", expect.anything());
  });

  it("fills remaining slots with unknown pages discovered via a product-flavored sitemap ahead of plain unknown pages", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));
    mockRepository({
      product: [discoveredPage("p1", "https://www.example.com/product/1")],
      unknown: [
        discoveredPage("u-plain", "https://www.example.com/random-page/", { pageType: "unknown", discoveredFrom: null }),
        discoveredPage("u-hinted", "https://www.example.com/some-listing/", {
          pageType: "unknown",
          discoveredFrom: "https://www.example.com/product-sitemap.xml",
        }),
      ],
    });

    const result = await collectProductPreview(TARGET, 2);

    expect(result.items).toHaveLength(2);
    expect(result.items.map((item) => item.discoveredPageId)).toEqual(["p1", "u-hinted"]);
  });

  it("never includes more than the strict small unknown-page limit", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));

    const manyUnknown = Array.from({ length: 20 }, (_, i) =>
      discoveredPage(`u${i}`, `https://www.example.com/page-${i}/`, { pageType: "unknown" })
    );

    mockRepository({ product: [], unknown: manyUnknown });

    const result = await collectProductPreview(TARGET, 10);

    expect(result.items.length).toBeLessThanOrEqual(3);
    expect(result.items.every((item) => item.discoveryPageType === "unknown")).toBe(true);
  });
});

describe("collectProductPreview — discovery vs. product-confirmation classification", () => {
  it("reports the discovery classification alongside a content-confirmed extraction, without mutating anything", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));
    mockRepository({
      product: [],
      unknown: [
        discoveredPage("u1", "https://www.example.com/product/wireless-mouse", {
          pageType: "unknown",
          discoveredFrom: "https://www.example.com/product-sitemap.xml",
        }),
      ],
    });

    const result = await collectProductPreview(TARGET, 10);

    expect(result.items).toHaveLength(1);
    expect(result.items[0].discoveryPageType).toBe("unknown");
    expect(result.items[0].productOutcome).toBe("confirmed_product");
    expect(result.items[0].status).toBe("ok");
  });

  it("reports a product-typed discovery candidate that extraction does NOT confirm", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(TRULY_NO_TITLE_HTML)));
    mockRepository({ product: [discoveredPage("p1", "https://www.example.com/product/tips-jimat-elektrik")], unknown: [] });

    const result = await collectProductPreview(TARGET, 10);

    expect(result.items[0].discoveryPageType).toBe("product");
    expect(result.items[0].productOutcome).toBe("not_product");
    expect(result.items[0].status).toBe("extraction_failed");
  });

  it("reports a page with a title and a product-shaped URL, but no corroborating signal, as merely probable — not confirmed, not a failure", async () => {
    const weakEvidenceHtml = `<!doctype html><html><head><title>Something Or Other</title></head><body></body></html>`;

    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(weakEvidenceHtml)));
    mockRepository({ product: [discoveredPage("p1", "https://www.example.com/product/something-or-other")], unknown: [] });

    const result = await collectProductPreview(TARGET, 10);

    expect(result.items[0].productOutcome).toBe("probable_product");
    expect(result.items[0].status).not.toBe("fetch_failed");
    expect(result.items[0].status).not.toBe("extraction_failed");
    expect(result.items[0].ingestionReady).toBe(false);
  });
});

describe("collectProductPageChunk — resumable chunked website collection (production incident fix)", () => {
  const TWELVE_PAGES = Array.from({ length: 12 }, (_, index) =>
    discoveredPage(`p${index + 1}`, `https://www.example.com/product/${index + 1}`)
  );

  /** Mirrors discovery/repository.ts's real `.range()` pagination — unlike mockRepository above, this actually respects `offset`/`pageSize` (collectProductPageChunk's own tier-2 query, exercised here with no known deals so tier 1 is always skipped) so cursor math is meaningfully exercised. */
  function mockPaginatedProductPages(allPages: ReturnType<typeof discoveredPage>[]) {
    getDiscoveredPagesMock.mockImplementation(async (params: { page: number; pageSize: number; offset?: number }) => {
      const from = params.offset ?? (params.page - 1) * params.pageSize;

      return { status: "ok", pages: allPages.slice(from, from + params.pageSize), total: allPages.length };
    });
  }

  it("processes only the first chunk-sized slice for cursor 0, out of a much larger batch", async () => {
    mockPaginatedProductPages(TWELVE_PAGES);
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));

    const result = await collectProductPageChunk(TARGET, 0, 5);

    expect(result.items).toHaveLength(5);
    expect(result.items.map((item) => item.discoveredPageId)).toEqual(["p1", "p2", "p3", "p4", "p5"]);
    expect(result.totalEligiblePages).toBe(12);
  });

  it("resumes at the next slice for a non-zero cursor — never re-processes the first chunk", async () => {
    mockPaginatedProductPages(TWELVE_PAGES);
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));

    const result = await collectProductPageChunk(TARGET, 5, 5);

    expect(result.items.map((item) => item.discoveredPageId)).toEqual(["p6", "p7", "p8", "p9", "p10"]);
  });

  it("returns fewer than chunkSize items once the list is exhausted — the caller's own final-chunk signal", async () => {
    mockPaginatedProductPages(TWELVE_PAGES);
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));

    const result = await collectProductPageChunk(TARGET, 10, 5);

    expect(result.items.map((item) => item.discoveredPageId)).toEqual(["p11", "p12"]);
    expect(result.totalEligiblePages).toBe(12);
  });

  it("is deterministic — repeated calls at the SAME cursor return the identical slice, never a shifting window", async () => {
    mockPaginatedProductPages(TWELVE_PAGES);
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));

    const first = await collectProductPageChunk(TARGET, 5, 5);
    const second = await collectProductPageChunk(TARGET, 5, 5);

    expect(second.items.map((item) => item.discoveredPageId)).toEqual(first.items.map((item) => item.discoveredPageId));
  });

  it("an individual page failure within a chunk does not abort the rest of that chunk", async () => {
    mockPaginatedProductPages(TWELVE_PAGES.slice(0, 5));
    let call = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        call += 1;

        if (call === 2) {
          throw new Error("network blew up");
        }

        return htmlResponse(JSON_LD_PRODUCT_HTML);
      })
    );

    const result = await collectProductPageChunk(TARGET, 0, 5);

    expect(result.items).toHaveLength(5);
    expect(result.items[1].status).toBe("fetch_failed");
    expect(result.items[0].status).toBe("ok");
    expect(result.items[2].status).toBe("ok");
  });

  it("returns an empty result when the repository query itself fails, rather than throwing", async () => {
    getDiscoveredPagesMock.mockResolvedValue({ status: "error" });
    vi.stubGlobal("fetch", vi.fn());

    const result = await collectProductPageChunk(TARGET, 0, 5);

    expect(result).toEqual({ items: [], totalEligiblePages: 0 });
  });
});

describe("collectProductPageChunk — deal-first monitoring priority (task section 5/7)", () => {
  const KNOWN_DEAL_PAGE = discoveredPage("known-1", "https://www.example.com/product/known-deal-widget");
  const PROMO_PAGE = discoveredPage("promo-1", "https://www.example.com/product/promo-widget", {
    discoveredFrom: "https://www.example.com/hot-deals/",
  });
  const ORDINARY_PAGE_A = discoveredPage("ord-a", "https://www.example.com/product/ordinary-a");
  const ORDINARY_PAGE_B = discoveredPage("ord-b", "https://www.example.com/product/ordinary-b");

  function mockKnownDeal(productUrl: string) {
    fromSpy.mockReturnValue({
      select: () => ({
        in: () => ({ eq: () => Promise.resolve({ data: [{ listing: { product_url: productUrl } }], error: null }) }),
      }),
    });
  }

  /** Distinguishes the known-deal tier (normalizedUrlIn present) from the ordinary tier (absent) by that one param — matches collector.ts's own two-query shape. */
  function mockTieredPages(knownDealPages: ReturnType<typeof discoveredPage>[], ordinaryPages: ReturnType<typeof discoveredPage>[]) {
    getDiscoveredPagesMock.mockImplementation(
      async (params: { offset?: number; pageSize: number; normalizedUrlIn?: string[] }) => {
        const source = params.normalizedUrlIn ? knownDealPages : ordinaryPages;
        const from = params.offset ?? 0;

        return { status: "ok", pages: source.slice(from, from + params.pageSize), total: source.length };
      }
    );
  }

  it("selects a known active/candidate deal page before any ordinary product page", async () => {
    mockKnownDeal(KNOWN_DEAL_PAGE.normalizedUrl);
    mockTieredPages([KNOWN_DEAL_PAGE], [ORDINARY_PAGE_A, ORDINARY_PAGE_B]);
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));

    const result = await collectProductPageChunk(TARGET, 0, 5);

    expect(result.items.map((item) => item.discoveredPageId)).toEqual(["known-1", "ord-a", "ord-b"]);
  });

  it("does not double-count a known-deal page in totalEligiblePages — the ordinary tier's own total already covers it", async () => {
    mockKnownDeal(KNOWN_DEAL_PAGE.normalizedUrl);
    // The ordinary (unfiltered) tier already includes the known-deal page — it is never excluded from it.
    mockTieredPages([KNOWN_DEAL_PAGE], [KNOWN_DEAL_PAGE, ORDINARY_PAGE_A, ORDINARY_PAGE_B]);
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));

    const result = await collectProductPageChunk(TARGET, 0, 5);

    expect(result.totalEligiblePages).toBe(3);
  });

  it("prioritizes a page discovered from a promo/clearance section within the ordinary tier, without an extra query", async () => {
    mockNoKnownDeals();
    mockTieredPages([], [ORDINARY_PAGE_A, PROMO_PAGE, ORDINARY_PAGE_B]);
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));

    const result = await collectProductPageChunk(TARGET, 0, 5);

    expect(result.items[0].discoveredPageId).toBe("promo-1");
  });

  it("does not skip a query call to learn totalEligiblePages when the known-deal tier alone already fills the chunk", async () => {
    mockKnownDeal(KNOWN_DEAL_PAGE.normalizedUrl);
    mockTieredPages(
      Array.from({ length: 5 }, (_, i) => discoveredPage(`known-${i}`, `https://www.example.com/product/known-${i}`)),
      [ORDINARY_PAGE_A]
    );
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));

    const result = await collectProductPageChunk(TARGET, 0, 5);

    expect(result.items).toHaveLength(5);
    // The ordinary tier's own total (1) still contributes to totalEligiblePages even though none of its rows were needed this chunk.
    expect(result.totalEligiblePages).toBe(1);
  });

  it("keeps the batch bounded to chunkSize even when both tiers together exceed it", async () => {
    mockKnownDeal(KNOWN_DEAL_PAGE.normalizedUrl);
    mockTieredPages(
      [KNOWN_DEAL_PAGE],
      Array.from({ length: 10 }, (_, i) => discoveredPage(`ord-${i}`, `https://www.example.com/product/ord-${i}`))
    );
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));

    const result = await collectProductPageChunk(TARGET, 0, 5);

    expect(result.items).toHaveLength(5);
  });

  it("degrades gracefully to ordinary-only selection when the known-deal lookup itself fails", async () => {
    fromSpy.mockReturnValue({
      select: () => ({ in: () => ({ eq: () => Promise.resolve({ data: null, error: { message: "db down" } }) }) }),
    });
    mockTieredPages([], [ORDINARY_PAGE_A]);
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));

    const result = await collectProductPageChunk(TARGET, 0, 5);

    expect(result.items.map((item) => item.discoveredPageId)).toEqual(["ord-a"]);
  });
});
