import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getDiscoveredPagesMock } = vi.hoisted(() => ({ getDiscoveredPagesMock: vi.fn() }));

vi.mock("./discovery/repository", () => ({ getDiscoveredPages: getDiscoveredPagesMock }));

import { collectProductPreview } from "./collector";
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
