import { describe, expect, it } from "vitest";

import type { BoundedFetchResult, RedirectHopTrace } from "./http";
import { parseShopeeProductIdentityFromUrl, resolveShopeeAffiliateLink } from "./resolve-link";

function traceOf(url: string): RedirectHopTrace {
  const parsed = new URL(url);

  return { hostname: parsed.hostname, pathname: parsed.pathname, queryKeys: [...parsed.searchParams.keys()] };
}

function okFetcher(finalUrl: string, html = "<html></html>") {
  return async (): Promise<BoundedFetchResult> => ({ ok: true, finalUrl, status: 200, html, hops: [traceOf(finalUrl)] });
}

describe("resolveShopeeAffiliateLink", () => {
  it("rejects an invalid URL", async () => {
    const result = await resolveShopeeAffiliateLink("not a url", { fetcher: okFetcher("https://shopee.com.my/x-i.1.2") });

    expect(result.status).toBe("INVALID_URL");
  });

  it("rejects a non-https URL without ever fetching", async () => {
    let called = false;
    const fetcher = async (): Promise<BoundedFetchResult> => {
      called = true;

      return { ok: true, finalUrl: "https://shopee.com.my/x-i.1.2", status: 200, html: "", hops: [] };
    };

    const result = await resolveShopeeAffiliateLink("http://shopee.com.my/x-i.1.2", { fetcher });

    expect(result.status).toBe("RESOLUTION_FAILED");
    expect(called).toBe(false);
  });

  // A. Canonical path pattern.
  it("A: resolves a direct Shopee product link via the canonical -i.{shopId}.{itemId} path", async () => {
    const result = await resolveShopeeAffiliateLink("https://shopee.com.my/Test-Product-i.12345.987654321", {
      fetcher: okFetcher("https://shopee.com.my/Test-Product-i.12345.987654321"),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "12345", itemId: "987654321" });
  });

  it("follows a shortlink to a real Shopee product page", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher("https://shopee.com.my/Some-Product-i.999.888"),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "999", itemId: "888" });
  });

  // B. Numeric itemid/shopid query parameters.
  it("B: extracts identity from itemid/shopid query parameters when there is no -i. path", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher("https://shopee.com.my/product?shopid=12345&itemid=987654321"),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "12345", itemId: "987654321" });
  });

  // C. camelCase / underscore query variants.
  it("C: extracts identity from camelCase itemId/shopId query parameters", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher("https://shopee.com.my/product?shopId=555&itemId=666"),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "555", itemId: "666" });
  });

  it("C: extracts identity from item_id/shop_id (underscore) query parameters", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher("https://shopee.com.my/product?shop_id=777&item_id=888"),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "777", itemId: "888" });
  });

  // D. Nested/encoded Shopee destination URL inside a redirect/app-link page.
  it("D: decodes a nested Shopee destination URL carried in a query parameter", async () => {
    const nested = encodeURIComponent("https://shopee.com.my/Real-Product-i.222.333");
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher(`https://shopee.com.my/universal-link?deferred=1&link=${nested}`),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "222", itemId: "333" });
  });

  it("D: decodes a nested destination URL that itself carries itemid/shopid query params", async () => {
    const nested = encodeURIComponent("https://shopee.com.my/product?itemid=444&shopid=555");
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher(`https://shopee.com.my/m/universal-link?redirect=${nested}`),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "555", itemId: "444" });
  });

  it("D: ignores a nested URL parameter that does not point at a recognised Shopee hostname", async () => {
    const nested = encodeURIComponent("https://evil.example.com/Real-Product-i.222.333");
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher(`https://shopee.com.my/universal-link?link=${nested}`),
    });

    expect(result.status).toBe("IDENTITY_UNRESOLVED");
  });

  // E. Random numbers in the title/path must never be treated as ids.
  it("E: does not treat random numbers in the product title/path as ids", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher("https://shopee.com.my/2024-New-Model-100-Pieces-Bundle?ref=fb&campaign=99"),
    });

    // A real, recognised Shopee page with no identifiable id is
    // IDENTITY_UNRESOLVED (recoverable via browser capture), never the
    // "genuinely broken link" RESOLUTION_FAILED state.
    expect(result.status).toBe("IDENTITY_UNRESOLVED");
  });

  // F. Non-Shopee final destination.
  it("F: rejects a link that resolves to a non-Shopee destination", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher("https://example.com/not-shopee"),
    });

    expect(result.status).toBe("NOT_SHOPEE");
  });

  it("reports RESOLUTION_FAILED when the fetch itself fails", async () => {
    const fetcher = async (): Promise<BoundedFetchResult> => ({ ok: false, reason: "Exceeded maximum of 5 redirects", hops: [] });

    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", { fetcher });

    expect(result).toMatchObject({ status: "RESOLUTION_FAILED" });
  });

  // H. Unknown Shopee URL -> IDENTITY_UNRESOLVED with a safe diagnostic, no tracking values leaked.
  it("H: reports a safe diagnostic (host/path/query-key NAMES only) when a Shopee page has no identifiable id", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher("https://shopee.com.my/search?keyword=washer&aff_sub=SECRET_TRACKING_TOKEN"),
    });

    expect(result.status).toBe("IDENTITY_UNRESOLVED");

    if (result.status === "IDENTITY_UNRESOLVED") {
      expect(result.diagnostic).toEqual({
        resolvedHost: "shopee.com.my",
        resolvedPathPattern: "/search",
        availableQueryKeys: ["keyword", "aff_sub"],
      });

      // The diagnostic must never carry the actual tracking VALUE.
      expect(JSON.stringify(result.diagnostic)).not.toContain("SECRET_TRACKING_TOKEN");
    }
  });

  // C. The exact production case: a category page carrying only affiliate
  // attribution query state — mmp_pid/uls_trackid/utm_* must NEVER be
  // interpreted as a product item/shop id.
  it("C: a category page with only affiliate-attribution query state is IDENTITY_UNRESOLVED, never guessing an id from mmp_pid/utm_*/the category number", async () => {
    const result = await resolveShopeeAffiliateLink("https://s.shopee.com.my/9zxWtA5oTZ", {
      fetcher: okFetcher(
        "https://shopee.com.my/Health-Beauty-cat.11000168?mmp_pid=affiliate_int_1-13022017&uls_trackid=5clf00v900cj&utm_campaign=id_lh8ipa42tw&utm_content=affiliate_int_1-13022017&utm_medium=affiliates&utm_source=an_18332983801&utm_term=9zxWtA5oTZ"
      ),
    });

    expect(result.status).toBe("IDENTITY_UNRESOLVED");

    if (result.status === "IDENTITY_UNRESOLVED") {
      expect(result.diagnostic.resolvedPathPattern).toBe("/Health-Beauty-cat.11000168");
    }
  });
});

describe("resolveShopeeAffiliateLink — /product/{shopId}/{itemId} path shape (server/extension parity)", () => {
  it("I: resolves the /product/{shopId}/{itemId} path — server now matches the extension's own identity parser", async () => {
    const result = await resolveShopeeAffiliateLink("https://shopee.com.my/product/1782513713/42534045317", {
      fetcher: okFetcher("https://shopee.com.my/product/1782513713/42534045317"),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "1782513713", itemId: "42534045317" });
  });

  it("resolves the same path with a trailing slash", async () => {
    const result = await resolveShopeeAffiliateLink("https://shopee.com.my/product/1782513713/42534045317/", {
      fetcher: okFetcher("https://shopee.com.my/product/1782513713/42534045317/"),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "1782513713", itemId: "42534045317" });
  });

  it("does not resolve a lookalike path whose segment is not exactly 'product'", async () => {
    const result = await resolveShopeeAffiliateLink("https://shopee.com.my/products/1782513713/42534045317", {
      fetcher: okFetcher("https://shopee.com.my/products/1782513713/42534045317"),
    });

    expect(result.status).toBe("IDENTITY_UNRESOLVED");
  });
});

describe("parseShopeeProductIdentityFromUrl", () => {
  it("parses the canonical -i.{shopId}.{itemId} path directly", () => {
    expect(parseShopeeProductIdentityFromUrl("https://shopee.com.my/Test-Product-i.12345.987654321")).toEqual({
      shopId: "12345",
      itemId: "987654321",
    });
  });

  it("parses /opaanlp/{shopId}/{itemId}", () => {
    expect(parseShopeeProductIdentityFromUrl("https://shopee.com.my/opaanlp/1782513713/42534045317")).toEqual({
      shopId: "1782513713",
      itemId: "42534045317",
    });
  });

  it("parses /product/{shopId}/{itemId}", () => {
    expect(parseShopeeProductIdentityFromUrl("https://shopee.com.my/product/1782513713/42534045317")).toEqual({
      shopId: "1782513713",
      itemId: "42534045317",
    });
  });

  it("returns null for a non-Shopee hostname — never trusts an arbitrary URL", () => {
    expect(parseShopeeProductIdentityFromUrl("https://example.com/product/1/2")).toBeNull();
  });

  it("returns null for a Shopee category page with no identifiable id", () => {
    expect(parseShopeeProductIdentityFromUrl("https://shopee.com.my/Health-Beauty-cat.11000168")).toBeNull();
  });

  it("returns null for a malformed URL string rather than throwing", () => {
    expect(parseShopeeProductIdentityFromUrl("not a url")).toBeNull();
  });

  it("rejects a non-https URL", () => {
    expect(parseShopeeProductIdentityFromUrl("http://shopee.com.my/product/1782513713/42534045317")).toBeNull();
  });
});

describe("resolveShopeeAffiliateLink — /opaanlp/{shopId}/{itemId} path shape", () => {
  const PRODUCTION_PATH = "/opaanlp/1782513713/42534045317";

  // A. The exact production shape.
  it("A: resolves the production /opaanlp/{shopId}/{itemId} path", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher(`https://shopee.com.my${PRODUCTION_PATH}`),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "1782513713", itemId: "42534045317" });
  });

  // B. Optional trailing slash.
  it("B: resolves the same path with a trailing slash", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher(`https://shopee.com.my${PRODUCTION_PATH}/`),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "1782513713", itemId: "42534045317" });
  });

  // C. Tracking query params present — resolved using pathname only.
  it("C: resolves using pathname only when Shopee tracking query params are present", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher(
        `https://shopee.com.my${PRODUCTION_PATH}?smtt=0.0.0&utm_source=affiliate&aff_sub=SECRET_TRACKING_TOKEN`
      ),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "1782513713", itemId: "42534045317" });
  });

  // D. A different (non-"opaanlp") segment must not be treated as this shape.
  it("D: does not resolve a lookalike path whose segment is not exactly 'opaanlp'", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher("https://shopee.com.my/random/1782513713/42534045317"),
    });

    expect(result.status).toBe("IDENTITY_UNRESOLVED");
  });

  // E. Malformed: non-numeric shopId.
  it("E: fails when the shopId segment is not digits-only", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher("https://shopee.com.my/opaanlp/foo/42534045317"),
    });

    expect(result.status).toBe("IDENTITY_UNRESOLVED");
  });

  // F. Malformed: non-numeric itemId.
  it("F: fails when the itemId segment is not digits-only", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher("https://shopee.com.my/opaanlp/1782513713/bar"),
    });

    expect(result.status).toBe("IDENTITY_UNRESOLVED");
  });

  // G. Original affiliate URL preserved byte-for-byte (resolver level: the
  // input string is never echoed into the result at all — only finalUrl is).
  it("G: never echoes the original affiliate URL into the resolved identity result", async () => {
    const originalAffiliateUrl = "https://shp.ee/abc123?aff_sub=CampaignX&aff_sub2=Bot";

    const result = await resolveShopeeAffiliateLink(originalAffiliateUrl, {
      fetcher: okFetcher(`https://shopee.com.my${PRODUCTION_PATH}?smtt=0.0.0`),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "1782513713", itemId: "42534045317" });

    if (result.status === "ok") {
      expect(result.finalUrl).not.toBe(originalAffiliateUrl);
      expect(result.finalUrl.startsWith("https://shopee.com.my")).toBe(true);
    }
  });
});
