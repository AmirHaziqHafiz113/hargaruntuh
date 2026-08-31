import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_DISCOVERY_LIMITS } from "./config";
import type { FetchBudget } from "./fetch";
import { walkSitemaps } from "./sitemap";

afterEach(() => {
  vi.unstubAllGlobals();
});

function xmlResponse(body: string): Response {
  return new Response(body, { status: 200, headers: { "content-type": "text/xml" } });
}

function allowAll() {
  return () => true;
}

const HOSTNAME = "www.example.com";

function freshBudget(remaining = 40): FetchBudget {
  return { remaining };
}

describe("walkSitemaps", () => {
  it("parses a normal urlset sitemap into leaf hrefs", async () => {
    const body = `<?xml version="1.0"?><urlset><url><loc>https://www.example.com/product/1</loc></url><url><loc>https://www.example.com/product/2</loc></url></urlset>`;

    vi.stubGlobal("fetch", vi.fn(async () => xmlResponse(body)));

    const result = await walkSitemaps({
      seedSitemapUrls: ["https://www.example.com/sitemap.xml"],
      hostname: HOSTNAME,
      isAllowed: allowAll(),
      budget: freshBudget(),
      limits: DEFAULT_DISCOVERY_LIMITS,
    });

    expect(result.sitemapFiles).toHaveLength(1);
    expect(result.sitemapFiles[0].fetched).toBe(true);
    expect(result.leafHrefs.map((leaf) => leaf.href)).toEqual([
      "https://www.example.com/product/1",
      "https://www.example.com/product/2",
    ]);
  });

  it("follows a sitemap index into its nested sitemaps", async () => {
    const indexBody = `<sitemapindex><sitemap><loc>https://www.example.com/sitemap-products.xml</loc></sitemap></sitemapindex>`;
    const leafBody = `<urlset><url><loc>https://www.example.com/product/9</loc></url></urlset>`;

    const fetchSpy = vi.fn(async (url: string) => {
      if (url.includes("sitemap-products")) {
        return xmlResponse(leafBody);
      }

      return xmlResponse(indexBody);
    });

    vi.stubGlobal("fetch", fetchSpy);

    const result = await walkSitemaps({
      seedSitemapUrls: ["https://www.example.com/sitemap.xml"],
      hostname: HOSTNAME,
      isAllowed: allowAll(),
      budget: freshBudget(),
      limits: DEFAULT_DISCOVERY_LIMITS,
    });

    expect(result.sitemapFiles).toHaveLength(2);
    expect(result.leafHrefs.map((leaf) => leaf.href)).toEqual(["https://www.example.com/product/9"]);
    expect(result.leafHrefs[0].discoveredFrom).toBe("https://www.example.com/sitemap-products.xml");
  });

  it("does not re-process the same sitemap URL twice (duplicate seed/nested references)", async () => {
    const fetchSpy = vi.fn(async () =>
      xmlResponse(`<urlset><url><loc>https://www.example.com/product/1</loc></url></urlset>`)
    );

    vi.stubGlobal("fetch", fetchSpy);

    const result = await walkSitemaps({
      seedSitemapUrls: ["https://www.example.com/sitemap.xml", "https://www.example.com/sitemap.xml"],
      hostname: HOSTNAME,
      isAllowed: allowAll(),
      budget: freshBudget(),
      limits: DEFAULT_DISCOVERY_LIMITS,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(result.sitemapFiles).toHaveLength(1);
  });

  it("never throws on malformed XML, and yields no leaf hrefs from it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => xmlResponse("<urlset><url><loc>not closed properly")));

    const result = await walkSitemaps({
      seedSitemapUrls: ["https://www.example.com/sitemap.xml"],
      hostname: HOSTNAME,
      isAllowed: allowAll(),
      budget: freshBudget(),
      limits: DEFAULT_DISCOVERY_LIMITS,
    });

    expect(result.leafHrefs).toEqual([]);
    expect(result.sitemapFiles).toHaveLength(1);
  });

  it("stops discovering further sitemap files once maxSitemapFiles is reached", async () => {
    const indexBody = `<sitemapindex>${Array.from({ length: 10 }, (_, i) => `<sitemap><loc>https://www.example.com/sitemap-${i}.xml</loc></sitemap>`).join("")}</sitemapindex>`;
    const leafBody = `<urlset><url><loc>https://www.example.com/product/1</loc></url></urlset>`;

    const fetchSpy = vi.fn(async (url: string) => xmlResponse(url.includes("sitemap-") ? leafBody : indexBody));

    vi.stubGlobal("fetch", fetchSpy);

    const limits = { ...DEFAULT_DISCOVERY_LIMITS, maxSitemapFiles: 3 };

    const result = await walkSitemaps({
      seedSitemapUrls: ["https://www.example.com/sitemap.xml"],
      hostname: HOSTNAME,
      isAllowed: allowAll(),
      budget: freshBudget(),
      limits,
    });

    expect(result.sitemapFiles.length).toBeLessThanOrEqual(3);
  });

  it("stops following nested sitemap indexes once maxSitemapIndexDepth is reached", async () => {
    let level = 0;
    const fetchSpy = vi.fn(async () => {
      level += 1;

      return xmlResponse(`<sitemapindex><sitemap><loc>https://www.example.com/level-${level}.xml</loc></sitemap></sitemapindex>`);
    });

    vi.stubGlobal("fetch", fetchSpy);

    const limits = { ...DEFAULT_DISCOVERY_LIMITS, maxSitemapFiles: 50, maxSitemapIndexDepth: 2 };

    const result = await walkSitemaps({
      seedSitemapUrls: ["https://www.example.com/sitemap.xml"],
      hostname: HOSTNAME,
      isAllowed: allowAll(),
      budget: freshBudget(),
      limits,
    });

    // depth 0 (seed) -> fetched, enqueues depth-1 child; depth 1 -> fetched,
    // enqueues depth-2 child; depth 2 -> fetched but refuses to enqueue a
    // depth-3 child. Exactly 3 sitemap files fetched, never unbounded.
    expect(result.sitemapFiles).toHaveLength(3);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("marks a sitemap URL disallowed by robots as blocked, without fetching it", async () => {
    const fetchSpy = vi.fn(async () => xmlResponse(`<urlset></urlset>`));

    vi.stubGlobal("fetch", fetchSpy);

    const result = await walkSitemaps({
      seedSitemapUrls: ["https://www.example.com/private-sitemap.xml"],
      hostname: HOSTNAME,
      isAllowed: (pathname: string) => !pathname.includes("private"),
      budget: freshBudget(),
      limits: DEFAULT_DISCOVERY_LIMITS,
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.blockedByRobots).toBe(1);
    expect(result.sitemapFiles).toEqual([
      {
        url: "https://www.example.com/private-sitemap.xml",
        discoveredFrom: null,
        robotsAllowed: false,
        fetched: false,
      },
    ]);
  });

  it("respects the shared request budget", async () => {
    const indexBody = `<sitemapindex>${Array.from({ length: 20 }, (_, i) => `<sitemap><loc>https://www.example.com/sitemap-${i}.xml</loc></sitemap>`).join("")}</sitemapindex>`;

    vi.stubGlobal("fetch", vi.fn(async () => xmlResponse(indexBody)));

    const budget = freshBudget(2);

    await walkSitemaps({
      seedSitemapUrls: ["https://www.example.com/sitemap.xml"],
      hostname: HOSTNAME,
      isAllowed: allowAll(),
      budget,
      limits: { ...DEFAULT_DISCOVERY_LIMITS, maxSitemapFiles: 100 },
    });

    expect(budget.remaining).toBe(0);
  });
});
