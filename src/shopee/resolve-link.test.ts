import { describe, expect, it } from "vitest";

import type { BoundedFetchResult } from "./http";
import { resolveShopeeAffiliateLink } from "./resolve-link";

function okFetcher(finalUrl: string, html = "<html></html>") {
  return async (): Promise<BoundedFetchResult> => ({ ok: true, finalUrl, status: 200, html });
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

      return { ok: true, finalUrl: "https://shopee.com.my/x-i.1.2", status: 200, html: "" };
    };

    const result = await resolveShopeeAffiliateLink("http://shopee.com.my/x-i.1.2", { fetcher });

    expect(result.status).toBe("RESOLUTION_FAILED");
    expect(called).toBe(false);
  });

  it("resolves a direct Shopee product link and extracts shop/item ids", async () => {
    const result = await resolveShopeeAffiliateLink("https://shopee.com.my/Haier-20KG-Washer-i.123.456", {
      fetcher: okFetcher("https://shopee.com.my/Haier-20KG-Washer-i.123.456"),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "123", itemId: "456" });
  });

  it("follows a shortlink to a real Shopee product page", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher("https://shopee.com.my/Some-Product-i.999.888"),
    });

    expect(result).toMatchObject({ status: "ok", shopId: "999", itemId: "888" });
  });

  it("rejects a link that resolves to a non-Shopee destination", async () => {
    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", {
      fetcher: okFetcher("https://example.com/not-shopee"),
    });

    expect(result.status).toBe("NOT_SHOPEE");
  });

  it("reports RESOLUTION_FAILED when the fetch itself fails", async () => {
    const fetcher = async (): Promise<BoundedFetchResult> => ({ ok: false, reason: "Exceeded maximum of 5 redirects" });

    const result = await resolveShopeeAffiliateLink("https://shp.ee/abc123", { fetcher });

    expect(result).toMatchObject({ status: "RESOLUTION_FAILED" });
  });

  it("reports RESOLUTION_FAILED when a Shopee page has no identifiable item/shop id", async () => {
    const result = await resolveShopeeAffiliateLink("https://shopee.com.my/search?keyword=washer", {
      fetcher: okFetcher("https://shopee.com.my/search?keyword=washer"),
    });

    expect(result.status).toBe("RESOLUTION_FAILED");
  });
});
