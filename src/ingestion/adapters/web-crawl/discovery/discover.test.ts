import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, upsertedTables } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  upsertedTables: [] as string[],
}));

/**
 * A minimal Supabase stand-in — this suite is about discoverRetailerSite's
 * own orchestration (robots -> sitemap -> HTML fallback -> classify ->
 * persist), not repository persistence semantics (covered separately by
 * repository.test.ts). Every call is recorded so tests can assert
 * `discovered_pages` is the ONLY table ever touched — task's own "no
 * product/listing writes, no ingestion triggered" requirement.
 */
vi.mock("@/lib/supabase-admin", () => ({
  supabaseAdmin: {
    from: fromSpy,
  },
}));

// Best-effort retailer-fetch usage logging (Admin Product Freshness & Cost
// Monitoring) is a separate, deliberately-isolated observability concern —
// mocked to a no-op here so it never shows up in this suite's own
// discovered_pages-only write assertions.
vi.mock("@/lib/observability/usage-events", () => ({ recordRetailerFetchUsage: vi.fn(async () => undefined) }));

import { DEFAULT_DISCOVERY_LIMITS, type DiscoveryLimits } from "./config";
import { discoverRetailerSite } from "./discover";

function xmlResponse(body: string): Response {
  return new Response(body, { status: 200, headers: { "content-type": "text/xml" } });
}

function htmlResponse(body: string): Response {
  return new Response(body, { status: 200, headers: { "content-type": "text/html" } });
}

function notFoundResponse(): Response {
  return new Response("not found", { status: 404 });
}

beforeEach(() => {
  upsertedTables.length = 0;
  fromSpy.mockImplementation((table: string) => {
    upsertedTables.push(table);

    return {
      select: () => ({ eq: () => ({ in: () => Promise.resolve({ data: [], error: null }) }) }),
      upsert: () => Promise.resolve({ error: null }),
    };
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const TARGET = { dataSourceId: "source-1", rootUrl: "https://www.example.com/", hostname: "www.example.com" };

const TIGHT_LIMITS: DiscoveryLimits = { ...DEFAULT_DISCOVERY_LIMITS, maxRequestsPerRun: 40 };

describe("discoverRetailerSite — root -> sitemap -> pages", () => {
  it("discovers and classifies product/category/sale URLs from a guessed sitemap.xml", async () => {
    // 6 content URLs — at/above HTML_FALLBACK_THRESHOLD, so HTML fallback
    // must NOT also fire; this test is about the sitemap path in isolation.
    const sitemapBody = `<urlset>
      <url><loc>https://www.example.com/product/1</loc></url>
      <url><loc>https://www.example.com/category/shoes</loc></url>
      <url><loc>https://www.example.com/sale/summer</loc></url>
      <url><loc>https://www.example.com/about-us</loc></url>
      <url><loc>https://www.example.com/contact</loc></url>
      <url><loc>https://www.example.com/faq</loc></url>
    </urlset>`;

    const fetchSpy = vi.fn(async (url: string) => {
      if (url.includes("robots.txt")) return notFoundResponse();
      if (url.includes("sitemap.xml")) return xmlResponse(sitemapBody);

      return notFoundResponse();
    });

    vi.stubGlobal("fetch", fetchSpy);

    const result = await discoverRetailerSite(TARGET, TIGHT_LIMITS);

    expect(result.productCandidates).toBe(1);
    expect(result.categoryCandidates).toBe(1);
    expect(result.saleCandidates).toBe(1);
    // 6 content URLs + the sitemap.xml file itself, persisted as a page_type: 'sitemap' row.
    expect(result.pagesDiscovered).toBe(7);
    expect(result.errors).toEqual([]);
    // No HTML fallback fetch to the root page — the sitemap alone was enough.
    expect(fetchSpy).not.toHaveBeenCalledWith("https://www.example.com/", expect.anything());
  });
});

describe("discoverRetailerSite — root '/' behavior is unchanged (Senheng-style, Part A)", () => {
  it("reports zero root-scope rejections when the configured root is the whole hostname", async () => {
    const sitemapBody = `<urlset>
      <url><loc>https://www.example.com/product/1</loc></url>
      <url><loc>https://www.example.com/sale/summer</loc></url>
    </urlset>`;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("robots.txt")) return notFoundResponse();
        if (url.includes("sitemap.xml")) return xmlResponse(sitemapBody);

        return notFoundResponse();
      })
    );

    const result = await discoverRetailerSite(TARGET, TIGHT_LIMITS);

    expect(result.rootScopeUrlsRejected).toBe(0);
    expect(result.rootScopeUrlsAccepted).toBeGreaterThan(0);
    expect(result.rootScopeUrlsSeen).toBe(result.rootScopeUrlsAccepted);
  });
});

describe("discoverRetailerSite — retailer root-path scope (Part A/B) — global-retailer sitemap filtering", () => {
  const ROOT_PATH_TARGET = { dataSourceId: "source-1", rootUrl: "https://www.example.com/my/", hostname: "www.example.com" };

  it("filters sitemap URLs through root-path scope BEFORE classification/storage — never persists a sibling locale URL", async () => {
    const sitemapBody = `<urlset>
      <url><loc>https://www.example.com/my/hot-deals/</loc></url>
      <url><loc>https://www.example.com/my/product/1</loc></url>
      <url><loc>https://www.example.com/fr/hot-deals/</loc></url>
      <url><loc>https://www.example.com/us/product/1</loc></url>
      <url><loc>https://www.example.com/africa-fr/product/1</loc></url>
    </urlset>`;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("robots.txt")) return notFoundResponse();
        if (url.includes("sitemap.xml")) return xmlResponse(sitemapBody);

        return notFoundResponse();
      })
    );

    const result = await discoverRetailerSite(ROOT_PATH_TARGET, TIGHT_LIMITS);

    // 2 in-scope content URLs + the sitemap.xml file itself.
    expect(result.pagesDiscovered).toBe(3);
    expect(result.rootScopeUrlsSeen).toBe(5);
    expect(result.rootScopeUrlsAccepted).toBe(2);
    expect(result.rootScopeUrlsRejected).toBe(3);
  });
});

describe("discoverRetailerSite — robots block respected", () => {
  it("stops entirely when robots.txt cannot be confirmed (conservative policy)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));

    const result = await discoverRetailerSite(TARGET, TIGHT_LIMITS);

    expect(result.pagesDiscovered).toBe(0);
    expect(result.pagesInserted).toBe(0);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0].stage).toBe("robots");
  });

  it("marks a robots-disallowed sitemap as blocked and never fetches it", async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      if (url.includes("robots.txt")) {
        return new Response("User-agent: *\nDisallow: /sitemap.xml", { status: 200, headers: { "content-type": "text/plain" } });
      }

      return notFoundResponse();
    });

    vi.stubGlobal("fetch", fetchSpy);

    const result = await discoverRetailerSite(TARGET, TIGHT_LIMITS);

    expect(result.blockedByRobots).toBeGreaterThanOrEqual(1);
    expect(fetchSpy).not.toHaveBeenCalledWith(expect.stringContaining("sitemap.xml"), expect.anything());
  });
});

describe("discoverRetailerSite — fallback root-link discovery", () => {
  it("falls back to HTML link extraction when the sitemap yields too few content URLs", async () => {
    const html = `<html><body>
      <a href="/product/only-one">One product</a>
      <a href="/category/only-one">One category</a>
    </body></html>`;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("robots.txt")) return notFoundResponse();
        if (url.includes("sitemap.xml")) return notFoundResponse();
        if (url === "https://www.example.com/") return htmlResponse(html);

        return notFoundResponse();
      })
    );

    const result = await discoverRetailerSite(TARGET, TIGHT_LIMITS);

    expect(result.productCandidates).toBeGreaterThanOrEqual(1);
    expect(result.categoryCandidates).toBeGreaterThanOrEqual(1);
  });

  it("follows a /hot-deals/ (sale-typed) root link as a follow-up page BEFORE an ordinary link that appears earlier in the DOM (task section 2 — deal-first discovery priority)", async () => {
    // maxHtmlPages: 3 -> root + 2 follow-up slots. Three root links, in DOM
    // order: an ordinary product link first, an ordinary category link
    // second, the sale-typed /hot-deals/ link LAST. Without prioritization,
    // the first two encountered (product, category) would win the 2
    // follow-up slots and /hot-deals/ would never be fetched at all.
    const rootHtml = `<html><body>
      <a href="/product/ordinary-widget">Ordinary product</a>
      <a href="/category/electronics">Electronics</a>
      <a href="/hot-deals/">Hot Deals</a>
    </body></html>`;

    const fetchSpy = vi.fn(async (url: string) => {
      if (url.includes("robots.txt")) return notFoundResponse();
      if (url.includes("sitemap.xml")) return notFoundResponse();
      if (url === "https://www.example.com/") return htmlResponse(rootHtml);

      return htmlResponse("<html><body></body></html>");
    });

    vi.stubGlobal("fetch", fetchSpy);

    await discoverRetailerSite(TARGET, TIGHT_LIMITS);

    expect(fetchSpy).toHaveBeenCalledWith("https://www.example.com/hot-deals/", expect.anything());
  });

  it("retains promo-page provenance: a product discovered ON a followed /hot-deals/ page records discovered_from = that promo page's URL (task section 3)", async () => {
    const rootHtml = `<html><body><a href="/hot-deals/">Hot Deals</a></body></html>`;
    const hotDealsHtml = `<html><body><a href="/product/discounted-item">Discounted Item</a></body></html>`;

    const fetchSpy = vi.fn(async (url: string) => {
      if (url.includes("robots.txt")) return notFoundResponse();
      if (url.includes("sitemap.xml")) return notFoundResponse();
      if (url === "https://www.example.com/") return htmlResponse(rootHtml);
      if (url === "https://www.example.com/hot-deals/") return htmlResponse(hotDealsHtml);

      return notFoundResponse();
    });

    vi.stubGlobal("fetch", fetchSpy);

    let upsertedRows: Array<{ normalized_url: string; discovered_from: string | null }> = [];

    fromSpy.mockImplementation((table: string) => {
      upsertedTables.push(table);

      return {
        select: () => ({ eq: () => ({ in: () => Promise.resolve({ data: [], error: null }) }) }),
        upsert: (rows: typeof upsertedRows) => {
          upsertedRows = rows;

          return Promise.resolve({ error: null });
        },
      };
    });

    await discoverRetailerSite(TARGET, TIGHT_LIMITS);

    const productRow = upsertedRows.find((row) => row.normalized_url === "https://www.example.com/product/discounted-item");

    expect(productRow?.discovered_from).toBe("https://www.example.com/hot-deals/");
  });

  it("does NOT fall back to HTML discovery when the sitemap already yielded enough content URLs", async () => {
    const sitemapBody = `<urlset>${Array.from({ length: 6 }, (_, i) => `<url><loc>https://www.example.com/product/${i}</loc></url>`).join("")}</urlset>`;

    const fetchSpy = vi.fn(async (url: string) => {
      if (url.includes("robots.txt")) return notFoundResponse();
      if (url.includes("sitemap.xml")) return xmlResponse(sitemapBody);

      return htmlResponse("<html></html>");
    });

    vi.stubGlobal("fetch", fetchSpy);

    await discoverRetailerSite(TARGET, TIGHT_LIMITS);

    expect(fetchSpy).not.toHaveBeenCalledWith("https://www.example.com/", expect.anything());
  });
});

describe("discoverRetailerSite — request budget enforced", () => {
  it("never exceeds maxRequestsPerRun total outbound fetches", async () => {
    const indexBody = `<sitemapindex>${Array.from({ length: 50 }, (_, i) => `<sitemap><loc>https://www.example.com/sitemap-${i}.xml</loc></sitemap>`).join("")}</sitemapindex>`;

    const fetchSpy = vi.fn(async (url: string) => {
      if (url.includes("robots.txt")) return notFoundResponse();

      return xmlResponse(indexBody);
    });

    vi.stubGlobal("fetch", fetchSpy);

    const limits: DiscoveryLimits = { ...DEFAULT_DISCOVERY_LIMITS, maxRequestsPerRun: 5, maxSitemapFiles: 100 };

    await discoverRetailerSite(TARGET, limits);

    expect(fetchSpy.mock.calls.length).toBeLessThanOrEqual(5);
  });
});

describe("discoverRetailerSite — no product/listing writes, no ingestion triggered", () => {
  it("only ever touches the discovered_pages table", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("robots.txt")) return notFoundResponse();
        if (url.includes("sitemap.xml")) return xmlResponse(`<urlset><url><loc>https://www.example.com/product/1</loc></url></urlset>`);

        return notFoundResponse();
      })
    );

    await discoverRetailerSite(TARGET, TIGHT_LIMITS);

    expect(fromSpy).toHaveBeenCalled();
    expect(new Set(upsertedTables)).toEqual(new Set(["discovered_pages"]));
  });
});

describe("discoverRetailerSite — malformed configured root URL", () => {
  it("fails safely without throwing or making any request", async () => {
    const fetchSpy = vi.fn();

    vi.stubGlobal("fetch", fetchSpy);

    const result = await discoverRetailerSite({ ...TARGET, rootUrl: "not a url" }, TIGHT_LIMITS);

    expect(result.pagesDiscovered).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
