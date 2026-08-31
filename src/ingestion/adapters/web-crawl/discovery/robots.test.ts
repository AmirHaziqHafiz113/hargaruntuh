import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_DISCOVERY_LIMITS } from "./config";
import type { FetchBudget } from "./fetch";
import { fetchRobots, parseRobotsTxt } from "./robots";

afterEach(() => {
  vi.unstubAllGlobals();
});

function textResponse(status: number, body: string, contentType = "text/plain"): Response {
  return new Response(body, { status, headers: { "content-type": contentType } });
}

describe("parseRobotsTxt", () => {
  it("disallows a path matched by a Disallow rule under our own group", () => {
    const { isAllowed } = parseRobotsTxt(["User-agent: cheapskitbot", "Disallow: /admin/"].join("\n"));

    expect(isAllowed("/admin/secret")).toBe(false);
    expect(isAllowed("/product/1")).toBe(true);
  });

  it("allows everything when there is no matching group at all", () => {
    const { isAllowed } = parseRobotsTxt(["User-agent: SomeOtherBot", "Disallow: /"].join("\n"));

    expect(isAllowed("/anything")).toBe(true);
  });

  it("falls back to the wildcard group when no group targets our agent specifically", () => {
    const { isAllowed } = parseRobotsTxt(["User-agent: *", "Disallow: /private/"].join("\n"));

    expect(isAllowed("/private/x")).toBe(false);
    expect(isAllowed("/public/x")).toBe(true);
  });

  it("prefers our specific agent's group over the wildcard group", () => {
    const body = ["User-agent: *", "Disallow: /", "", "User-agent: cheapskitbot", "Disallow:", "Allow: /"].join("\n");
    const { isAllowed } = parseRobotsTxt(body);

    expect(isAllowed("/product/1")).toBe(true);
  });

  it("an Allow rule overrides a shorter or equal-length Disallow rule", () => {
    const body = ["User-agent: cheapskitbot", "Disallow: /category/", "Allow: /category/sale/"].join("\n");
    const { isAllowed } = parseRobotsTxt(body);

    expect(isAllowed("/category/sale/summer")).toBe(true);
    expect(isAllowed("/category/other")).toBe(false);
  });

  it("extracts declared Sitemap URLs", () => {
    const body = ["User-agent: *", "Disallow:", "Sitemap: https://www.example.com/sitemap.xml", "Sitemap: https://www.example.com/sitemap2.xml"].join(
      "\n"
    );
    const { sitemaps } = parseRobotsTxt(body);

    expect(sitemaps).toEqual(["https://www.example.com/sitemap.xml", "https://www.example.com/sitemap2.xml"]);
  });

  it("ignores comments and blank lines without throwing", () => {
    const body = ["# comment", "", "User-agent: *", "# another comment", "Disallow: /x/"].join("\n");

    expect(() => parseRobotsTxt(body)).not.toThrow();
  });

  it("never throws on a completely malformed body", () => {
    expect(() => parseRobotsTxt("not a robots file at all\n\x00\x01binary garbage")).not.toThrow();
  });
});

describe("fetchRobots", () => {
  it("returns allowed_all for a 404 robots.txt (standard convention)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => textResponse(404, "Not Found")));

    const budget: FetchBudget = { remaining: 10 };
    const result = await fetchRobots("https://www.example.com", "www.example.com", budget, DEFAULT_DISCOVERY_LIMITS);

    expect(result).toEqual({ status: "allowed_all", sitemaps: [] });
  });

  it("parses a successfully fetched robots.txt", async () => {
    const body = ["User-agent: *", "Disallow: /admin/", "Sitemap: https://www.example.com/sitemap.xml"].join("\n");

    vi.stubGlobal("fetch", vi.fn(async () => textResponse(200, body)));

    const budget: FetchBudget = { remaining: 10 };
    const result = await fetchRobots("https://www.example.com", "www.example.com", budget, DEFAULT_DISCOVERY_LIMITS);

    expect(result.status).toBe("parsed");
    if (result.status === "parsed") {
      expect(result.isAllowed("/admin/x")).toBe(false);
      expect(result.isAllowed("/product/1")).toBe(true);
      expect(result.sitemaps).toEqual(["https://www.example.com/sitemap.xml"]);
    }
  });

  it("treats a network error as unreachable (conservative policy)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network down"); }));

    const budget: FetchBudget = { remaining: 10 };
    const result = await fetchRobots("https://www.example.com", "www.example.com", budget, DEFAULT_DISCOVERY_LIMITS);

    expect(result).toEqual({ status: "unreachable" });
  });

  it("treats a 500 response as unreachable, not as allowed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => textResponse(500, "Internal Server Error")));

    const budget: FetchBudget = { remaining: 10 };
    const result = await fetchRobots("https://www.example.com", "www.example.com", budget, DEFAULT_DISCOVERY_LIMITS);

    expect(result).toEqual({ status: "unreachable" });
  });

  it("treats an exhausted budget as unreachable rather than fetching anyway", async () => {
    const fetchSpy = vi.fn(async () => textResponse(200, "User-agent: *\nDisallow:"));

    vi.stubGlobal("fetch", fetchSpy);

    const budget: FetchBudget = { remaining: 0 };
    const result = await fetchRobots("https://www.example.com", "www.example.com", budget, DEFAULT_DISCOVERY_LIMITS);

    expect(result).toEqual({ status: "unreachable" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
