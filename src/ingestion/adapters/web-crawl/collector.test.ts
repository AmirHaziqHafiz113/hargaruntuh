import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getDiscoveredPagesMock } = vi.hoisted(() => ({ getDiscoveredPagesMock: vi.fn() }));

vi.mock("./discovery/repository", () => ({ getDiscoveredPages: getDiscoveredPagesMock }));

import { collectProductPreview } from "./collector";
import { JSON_LD_MISSING_PRICE_HTML, JSON_LD_PRODUCT_HTML, NO_EVIDENCE_HTML } from "./test-fixtures";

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

/**
 * A param-aware mock standing in for the repository — mirrors what real
 * Postgres filtering would return for each of selectCandidatePages()'s
 * three tiered queries (product / sitemap-hinted unknown / any unknown),
 * so tests can assert on the actual PRIORITY the collector applies rather
 * than on a single fixed page list.
 */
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
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("collectProductPreview — page eligibility", () => {
  it("only queries discovered_pages for page_type: 'product' and discovery_status: 'discovered'", async () => {
    getDiscoveredPagesMock.mockResolvedValue({ status: "ok", pages: [], total: 0 });
    vi.stubGlobal("fetch", vi.fn());

    await collectProductPreview(TARGET, 10);

    expect(getDiscoveredPagesMock).toHaveBeenCalledWith(
      expect.objectContaining({ dataSourceId: "source-1", pageType: "product", discoveryStatus: "discovered" })
    );
  });
});

describe("collectProductPreview — bounded batch", () => {
  it("never requests more than MAX_PRODUCT_PREVIEW_LIMIT even when a larger limit is passed", async () => {
    getDiscoveredPagesMock.mockResolvedValue({ status: "ok", pages: [], total: 0 });
    vi.stubGlobal("fetch", vi.fn());

    await collectProductPreview(TARGET, 999);

    expect(getDiscoveredPagesMock).toHaveBeenCalledWith(expect.objectContaining({ pageSize: 10 }));
  });

  it("returns totalEligiblePages from the repository count, independent of how many were actually fetched", async () => {
    getDiscoveredPagesMock.mockResolvedValue({
      status: "ok",
      pages: [discoveredPage("p1", "https://www.example.com/product/1")],
      total: 47,
    });
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));

    const result = await collectProductPreview(TARGET, 1);

    expect(result.totalEligiblePages).toBe(47);
  });
});

describe("collectProductPreview — fetch safety reused", () => {
  it("never fetches an out-of-scope URL, even if the repository somehow returned one", async () => {
    const fetchSpy = vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML));

    vi.stubGlobal("fetch", fetchSpy);
    getDiscoveredPagesMock.mockResolvedValue({
      status: "ok",
      pages: [discoveredPage("p1", "https://malicious.example/product/1")],
      total: 1,
    });

    const result = await collectProductPreview(TARGET, 10);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.items[0].status).toBe("fetch_failed");
  });

  it("respects a shared request budget across the batch", async () => {
    const fetchSpy = vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML));

    vi.stubGlobal("fetch", fetchSpy);
    getDiscoveredPagesMock.mockResolvedValue({
      status: "ok",
      pages: [
        discoveredPage("p1", "https://www.example.com/product/1"),
        discoveredPage("p2", "https://www.example.com/product/2"),
        discoveredPage("p3", "https://www.example.com/product/3"),
      ],
      total: 3,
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
    getDiscoveredPagesMock.mockResolvedValue({
      status: "ok",
      pages: [
        discoveredPage("p1", "https://www.example.com/product/broken"),
        discoveredPage("p2", "https://www.example.com/product/ok"),
      ],
      total: 2,
    });

    const result = await collectProductPreview(TARGET, 10);

    expect(result.items).toHaveLength(2);
    expect(result.items[0].status).toBe("fetch_failed");
    expect(result.items[1].status).toBe("ok");
  });

  it("isolates one page's extraction failure (missing price) without affecting the others", async () => {
    let call = 0;
    const fetchSpy = vi.fn(async () => {
      call += 1;

      return htmlResponse(call === 1 ? JSON_LD_MISSING_PRICE_HTML : JSON_LD_PRODUCT_HTML);
    });

    vi.stubGlobal("fetch", fetchSpy);
    getDiscoveredPagesMock.mockResolvedValue({
      status: "ok",
      pages: [
        discoveredPage("p1", "https://www.example.com/product/no-price"),
        discoveredPage("p2", "https://www.example.com/product/ok"),
      ],
      total: 2,
    });

    const result = await collectProductPreview(TARGET, 10);

    expect(result.items[0].status).toBe("extraction_failed");
    expect(result.items[0].listing).toBeNull();
    expect(result.items[1].status).toBe("ok");
    expect(result.items[1].listing).not.toBeNull();
  });

  it("produces a valid NormalizedListing-backed item for a well-formed page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));
    getDiscoveredPagesMock.mockResolvedValue({
      status: "ok",
      pages: [discoveredPage("p1", "https://www.example.com/product/wireless-mouse")],
      total: 1,
    });

    const result = await collectProductPreview(TARGET, 10);

    expect(result.items[0].status).toBe("ok");
    expect(result.items[0].listing?.title).toBe("Wireless Mouse");
    expect(result.items[0].listing?.currentPrice).toBe(99);
  });
});

describe("collectProductPreview — tiered candidate selection (task item 6)", () => {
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

  it("never includes more than the strict small unknown-page limit, even when many unknown pages exist and the batch has room", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(JSON_LD_PRODUCT_HTML)));

    const manyUnknown = Array.from({ length: 20 }, (_, i) =>
      discoveredPage(`u${i}`, `https://www.example.com/page-${i}/`, { pageType: "unknown" })
    );

    mockRepository({ product: [], unknown: manyUnknown });

    const result = await collectProductPreview(TARGET, 10);

    // MAX_UNKNOWN_PREVIEW_CANDIDATES is 3 — far fewer than the 10-page
    // batch budget and the 20 unknown pages available.
    expect(result.items.length).toBeLessThanOrEqual(3);
    expect(result.items.every((item) => item.discoveryPageType === "unknown")).toBe(true);
  });

  it("never selects category/sale/sitemap/other/blocked/error pages as candidates", async () => {
    vi.stubGlobal("fetch", vi.fn());
    mockRepository({ product: [], unknown: [] });

    await collectProductPreview(TARGET, 10);

    for (const call of getDiscoveredPagesMock.mock.calls) {
      const params = call[0] as { pageType?: string; discoveryStatus?: string };

      if (params.pageType !== undefined) {
        expect(["product", "unknown"]).toContain(params.pageType);
      }

      if (params.discoveryStatus !== undefined) {
        expect(params.discoveryStatus).toBe("discovered");
      }
    }
  });
});

describe("collectProductPreview — discovery vs. extraction classification (task item 7)", () => {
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
    expect(result.items[0].confirmedProduct).toBe(true);
    expect(result.items[0].status).toBe("ok");
  });

  it("reports a product-typed discovery candidate that extraction does NOT confirm", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(NO_EVIDENCE_HTML)));
    mockRepository({ product: [discoveredPage("p1", "https://www.example.com/tips-jimat-elektrik/")], unknown: [] });

    const result = await collectProductPreview(TARGET, 10);

    expect(result.items[0].discoveryPageType).toBe("product");
    expect(result.items[0].confirmedProduct).toBe(false);
    expect(result.items[0].status).toBe("extraction_failed");
  });
});
