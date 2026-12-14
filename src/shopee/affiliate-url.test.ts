import { afterEach, describe, expect, it, vi } from "vitest";

import { APIFY_DISCOVERY_SUB_ID, buildShopeeAffiliateUrl, getShopeeAffiliateId } from "./affiliate-url";

const PRODUCT = "https://shopee.com.my/Sample-Earbuds-i.444555.111222333";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("buildShopeeAffiliateUrl", () => {
  it("builds the s.shopee.com.my an_redir URL with origin_link, affiliate_id and sub_id", () => {
    expect(buildShopeeAffiliateUrl({ productUrl: PRODUCT, affiliateId: "12345", subId: "apify-discovery" })).toBe(
      "https://s.shopee.com.my/an_redir?origin_link=https%3A%2F%2Fshopee.com.my%2FSample-Earbuds-i.444555.111222333&affiliate_id=12345&sub_id=apify-discovery"
    );
  });

  it("URL-encodes origin_link (round-trips exactly, including its own query string)", () => {
    const product = "https://shopee.com.my/Name-i.1.2?sp_atk=abc&xptdk=a b/c";
    const url = buildShopeeAffiliateUrl({ productUrl: product, affiliateId: "99", subId: "x" }) as string;
    const parsed = new URL(url);

    expect(parsed.origin + parsed.pathname).toBe("https://s.shopee.com.my/an_redir");
    expect(url).not.toContain("?sp_atk");
    expect(url.split("?").length).toBe(2);
    expect(parsed.searchParams.get("origin_link")).toBe(new URL(product).toString());
    expect(parsed.searchParams.get("affiliate_id")).toBe("99");
  });

  it("includes sub_id when supplied and omits it cleanly when absent, null or blank", () => {
    for (const subId of [undefined, null, "", "   "]) {
      const url = buildShopeeAffiliateUrl({ productUrl: PRODUCT, affiliateId: "1", subId }) as string;

      expect(url).not.toContain("sub_id");
      expect(url.endsWith("&affiliate_id=1")).toBe(true);
    }

    expect(new URL(buildShopeeAffiliateUrl({ productUrl: PRODUCT, affiliateId: "1", subId: " a b " }) as string).searchParams.get("sub_id")).toBe("a b");
  });

  it("exposes the stable Apify sub_id", () => {
    expect(APIFY_DISCOVERY_SUB_ID).toBe("apify-discovery");
  });

  it("drops the URL fragment and upgrades http to https", () => {
    const url = buildShopeeAffiliateUrl({ productUrl: "http://www.shopee.com.my/x-i.1.2#reviews", affiliateId: "1" }) as string;

    expect(new URL(url).searchParams.get("origin_link")).toBe("https://www.shopee.com.my/x-i.1.2");
  });

  it.each(["", "not a url", "javascript:alert(1)", "ftp://shopee.com.my/x", "https://example.com/x-i.1.2", "https://shopee.sg/x-i.1.2", "https://s.shopee.com.my/abc", "https://shopee.com.my.evil.com/x"])(
    "returns null (never throws) for an invalid or non-Shopee-MY product URL: %p",
    (productUrl) => {
      expect(buildShopeeAffiliateUrl({ productUrl, affiliateId: "1" })).toBeNull();
    }
  );

  it.each(["", "   ", undefined as unknown as string])("returns null when the affiliate id is blank (%p)", (affiliateId) => {
    expect(buildShopeeAffiliateUrl({ productUrl: PRODUCT, affiliateId })).toBeNull();
  });

  it("makes no network call", () => {
    const fetchSpy = vi.fn();

    vi.stubGlobal("fetch", fetchSpy);
    buildShopeeAffiliateUrl({ productUrl: PRODUCT, affiliateId: "1" });

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("getShopeeAffiliateId", () => {
  it("reads SHOPEE_AFFILIATE_ID, trimmed, and treats unset/blank as absent", () => {
    expect(getShopeeAffiliateId({ SHOPEE_AFFILIATE_ID: " 777 " })).toBe("777");
    expect(getShopeeAffiliateId({ SHOPEE_AFFILIATE_ID: "  " })).toBeUndefined();
    expect(getShopeeAffiliateId({})).toBeUndefined();
  });

  it("does not treat SHOPEE_AFFILIATE_APP_ID (the Open API credential) as the affiliate id", () => {
    expect(getShopeeAffiliateId({ SHOPEE_AFFILIATE_APP_ID: "app-id" })).toBeUndefined();
  });
});
