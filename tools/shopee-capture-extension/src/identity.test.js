import { describe, expect, it } from "vitest";

import { extractShopeeIdentityFromUrl } from "./identity";

describe("extractShopeeIdentityFromUrl", () => {
  it("extracts identity from the canonical -i.{shopId}.{itemId} path", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/Haier-Washer-i.123.456")).toEqual({
      shopId: "123",
      itemId: "456",
    });
  });

  it("extracts identity from the /opaanlp/{shopId}/{itemId} path", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/opaanlp/1782513713/42534045317")).toEqual({
      shopId: "1782513713",
      itemId: "42534045317",
    });
  });

  it("extracts identity from itemid/shopid query parameters", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/product?shopid=555&itemid=666")).toEqual({
      shopId: "555",
      itemId: "666",
    });
  });

  it("returns null for a page with no identifiable Shopee product id", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/search?keyword=washer")).toBeNull();
  });

  it("never invents an id from unrelated numbers in the path", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/random/1782513713/42534045317")).toBeNull();
  });

  it("returns null for a malformed URL", () => {
    expect(extractShopeeIdentityFromUrl("not a url")).toBeNull();
  });
});
